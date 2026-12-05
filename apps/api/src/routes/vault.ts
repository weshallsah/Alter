import type { Address } from "@alter/chain";
import { VaultInputSchema, type Me } from "@alter/core";
import { schema } from "@alter/db";
import { and, count, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { findVault, latestCharter, presentVault, saveCharter, toTinybar, type VaultRow } from "../vaults.js";
import { eventually } from "./cards.js";
import { clearStatusCache } from "./status.js";

const { deployAttempts, vaults } = schema;

/** Advisory lock that queues deploy reservations from every account, so the daily count cannot be overrun. */
const LOCK_BUDGET = 0x616c7477;
/** A pending attempt older than this belongs to a deploy that died (the receipt wait is at most 120 s). */
const STALE_PENDING = sql`now() - interval '10 minutes'`;
export const DEFAULT_MAX_DEPLOYS_PER_DAY = 20;

function maxDeploysFromEnv(): number {
  const raw = process.env.MAX_DEPLOYS_PER_DAY;
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_DEPLOYS_PER_DAY;
}

/** deployWallet names the contract it made when the mirror node is slow to show it: "deployed 0x… but …". */
export const deployedAddressOf = (err: unknown): Address | null => {
  const m = /\bdeployed (0x[0-9a-fA-F]{40})\b/.exec(err instanceof Error ? err.message : "");
  return m ? (m[1]!.toLowerCase() as Address) : null;
};

// An account's EVM address never changes, so one mirror read per account is enough.
const evmCache = new Map<string, `0x${string}`>();

export const vaultRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  async function evmAddressOf(accountId: string): Promise<`0x${string}`> {
    const hit = evmCache.get(accountId);
    if (hit) return hit;
    try {
      const { evmAddress } = await chain.accountIdentity(accountId);
      evmCache.set(accountId, evmAddress);
      return evmAddress;
    } catch (err) {
      app.log.warn(err);
      throw new HttpError(502, "Could not read your account from the Hedera mirror node. Try again.");
    }
  }

  app.get("/me", async (req): Promise<Me> => {
    const accountId = requireAccount(deps, req);
    const vault = await findVault(requireDb(deps), accountId);
    return {
      accountId,
      evmAddress: (vault?.ownerEvm as `0x${string}` | undefined) ?? (await evmAddressOf(accountId)),
      vault: vault ? presentVault(vault) : null,
    };
  });

  type Deployed = { contractId: string; address: string; txHash: string };
  const db = () => requireDb(deps);
  const setAttempt = (id: string, values: Partial<typeof deployAttempts.$inferInsert>) =>
    db().update(deployAttempts).set(values).where(eq(deployAttempts.id, id));

  /** Store the vault (and a first Charter) for a contract that is on chain. Short, and after the deploy. */
  async function saveVault(attemptId: string, accountId: string, ownerEvm: string, deployed: Deployed, perTradeLimit: number, dailyCap: number) {
    // Logged before the insert: if saving fails, this line is how the vault is found again.
    app.log.info({ accountId, ownerEvm, ...deployed }, "vault deployed");
    try {
      const row = await db().transaction(async (tx) => {
        const [row] = await tx
          .insert(vaults)
          .values({ ownerAccountId: accountId, ownerEvm, contractId: deployed.contractId, address: deployed.address, deployTx: deployed.txHash })
          .returning();
        if (!(await latestCharter(tx, accountId))) {
          await saveCharter(tx, accountId, {
            allowedTokens: [],
            bannedTokens: [],
            maxTradeAmount: perTradeLimit,
            dailyCapAmount: dailyCap,
            maxSlippageBps: 100,
            statement: `Set when the vault was made: up to ${perTradeLimit} HBAR per trade and ${dailyCap} HBAR per day.`,
          });
        }
        await tx.update(deployAttempts).set({ status: "saved", contractId: deployed.contractId, address: deployed.address }).where(eq(deployAttempts.id, attemptId));
        return row!;
      });
      clearStatusCache(accountId);
      return row;
    } catch (err) {
      app.log.error({ err, accountId, ...deployed }, "vault deployed but not saved");
      await setAttempt(attemptId, { status: "deployed", contractId: deployed.contractId, address: deployed.address }).catch(() => {});
      throw new HttpError(500, `Your vault was deployed (${deployed.contractId}) but could not be saved. Contact the operator with this ID.`);
    }
  }

  /** The contract at `address` once the mirror node shows it with its creating transaction, else null. */
  async function findDeployed(address: Address): Promise<Deployed | null> {
    let found: { contractId: string; txHash: string } | null = null;
    await eventually(deps, async () => (found = await chain.deployedContract(address).catch(() => null)) !== null);
    return found ? { ...(found as { contractId: string; txHash: string }), address } : null;
  }

  /** Deploy the user's AlterVault with the deployer key. The user signs nothing; the operator pays. */
  app.post("/vault", limited(deps, "vault"), async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const { perTradeLimit, dailyCap } = VaultInputSchema.parse(req.body);
    const send = (row: VaultRow, created: boolean) =>
      reply.status(created ? 201 : 200).send({ vault: presentVault(row), deployTx: row.deployTx, calls: [] });

    const existing = await findVault(db(), accountId);
    if (existing) return send(existing, false);
    const ownerEvm = await evmAddressOf(accountId);
    const maxPerDay = deps.maxDeploysPerDay ?? maxDeploysFromEnv();

    // A contract an earlier attempt deployed but could not save is saved now, never paid for twice.
    const [orphan] = await db()
      .select()
      .from(deployAttempts)
      .where(and(eq(deployAttempts.accountId, accountId), eq(deployAttempts.status, "deployed"), isNotNull(deployAttempts.address)))
      .orderBy(desc(deployAttempts.startedAt))
      .limit(1);
    if (orphan) {
      const deployed = await findDeployed(orphan.address as Address);
      if (!deployed) throw new HttpError(503, `Your vault was deployed at ${orphan.address} but Hedera does not show it yet. Try again in a minute.`);
      return send(await saveVault(orphan.id, accountId, ownerEvm, deployed, perTradeLimit, dailyCap), true);
    }

    // Reserve the attempt in a short transaction; the deploy itself runs outside any transaction.
    const reserved = await db().transaction(async (tx): Promise<{ raced: VaultRow } | { attemptId: string }> => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_BUDGET}, 0)`);
      const raced = await findVault(tx, accountId);
      if (raced) return { raced };
      // One deploy at a time per account, across api processes: a double click must not pay for two vaults.
      const [running] = await tx
        .select({ id: deployAttempts.id })
        .from(deployAttempts)
        .where(and(eq(deployAttempts.accountId, accountId), eq(deployAttempts.status, "pending"), gt(deployAttempts.startedAt, STALE_PENDING)))
        .limit(1);
      if (running) throw new HttpError(409, "Your vault is being deployed. Wait a moment and reload.");
      // Every attempt counts, saved or not: each one may have cost the operator HBAR.
      const [today] = await tx
        .select({ n: count() })
        .from(deployAttempts)
        .where(gt(deployAttempts.startedAt, sql`now() - interval '1 day'`));
      if ((today?.n ?? 0) >= maxPerDay) {
        throw new HttpError(429, `Alter has already made ${maxPerDay} vaults in the last 24 hours, its daily limit on testnet. Try again later.`);
      }
      const [attempt] = await tx.insert(deployAttempts).values({ accountId }).returning({ id: deployAttempts.id });
      return { attemptId: attempt!.id };
    });
    if ("raced" in reserved) return send(reserved.raced, false);
    const { attemptId } = reserved;

    let deployed: Deployed;
    try {
      deployed = await chain.deployVault({ owner: ownerEvm, perTradeLimit: toTinybar(perTradeLimit), dailyCap: toTinybar(dailyCap) });
    } catch (err) {
      const address = deployedAddressOf(err);
      if (!address) {
        // An HttpError is raised before anything is sent (missing deploy env), so it spends none of the budget.
        if (err instanceof HttpError) {
          await db().delete(deployAttempts).where(eq(deployAttempts.id, attemptId));
          throw err;
        }
        await setAttempt(attemptId, { status: "failed" });
        app.log.error(err);
        throw new HttpError(502, "The vault could not be deployed on Hedera testnet. Nothing was saved; try again.");
      }
      // The contract exists; only the mirror node is behind. Keep its address so it is saved, not deployed again.
      app.log.warn({ err, accountId, address }, "vault deployed, mirror node behind");
      await setAttempt(attemptId, { status: "deployed", address });
      const found = await findDeployed(address);
      if (!found) throw new HttpError(503, `Your vault was deployed at ${address} but Hedera does not show it yet. Try again in a minute.`);
      deployed = found;
    }
    return send(await saveVault(attemptId, accountId, ownerEvm, deployed, perTradeLimit, dailyCap), true);
  });
};
