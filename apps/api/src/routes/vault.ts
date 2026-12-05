import { SELLING_VAULT_VERSION, type Address } from "@alter/chain";
import { VaultInputSchema, type Me } from "@alter/core";
import { schema } from "@alter/db";
import { and, count, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { canSellCached, findVault, latestCharter, presentVault, requireVault, saveCharter, toTinybar, type VaultRow } from "../vaults.js";
import { movePlan } from "../vault-move.js";
import { eventually } from "./cards.js";
import { clearStatusCache } from "./status.js";

const { cards, deployAttempts, vaults } = schema;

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
      vault: vault ? { ...presentVault(vault), ...(await canSellCached(vault.address as Address, chain.vaultVersion)) } : null,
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

  /**
   * Deploys a vault for `accountId` under the shared daily budget, one deploy at a time per account, and stores it
   * with `save`. A contract an earlier attempt deployed but could not store is stored now, never paid for twice.
   * `done` answers the vault when there is nothing (left) to deploy, checked again under the budget lock.
   */
  async function deployAndSave(
    accountId: string,
    ownerEvm: string,
    limits: { perTradeLimit: number; dailyCap: number },
    done: (tx: Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0]) => Promise<VaultRow | null>,
    save: (attemptId: string, deployed: Deployed) => Promise<VaultRow>,
  ): Promise<{ row: VaultRow; created: boolean }> {
    const maxPerDay = deps.maxDeploysPerDay ?? maxDeploysFromEnv();
    const [orphan] = await db()
      .select()
      .from(deployAttempts)
      .where(and(eq(deployAttempts.accountId, accountId), eq(deployAttempts.status, "deployed"), isNotNull(deployAttempts.address)))
      .orderBy(desc(deployAttempts.startedAt))
      .limit(1);
    if (orphan) {
      const deployed = await findDeployed(orphan.address as Address);
      if (!deployed) throw new HttpError(503, `Your vault was deployed at ${orphan.address} but Hedera does not show it yet. Try again in a minute.`);
      return { row: await save(orphan.id, deployed), created: true };
    }

    // Reserve the attempt in a short transaction; the deploy itself runs outside any transaction.
    const reserved = await db().transaction(async (tx): Promise<{ raced: VaultRow } | { attemptId: string }> => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_BUDGET}, 0)`);
      const raced = await done(tx);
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
    if ("raced" in reserved) return { row: reserved.raced, created: false };
    const { attemptId } = reserved;

    let deployed: Deployed;
    try {
      deployed = await chain.deployVault({ owner: ownerEvm as Address, perTradeLimit: toTinybar(limits.perTradeLimit), dailyCap: toTinybar(limits.dailyCap) });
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
    return { row: await save(attemptId, deployed), created: true };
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
    const { row, created } = await deployAndSave(
      accountId,
      ownerEvm,
      { perTradeLimit, dailyCap },
      (tx) => findVault(tx, accountId),
      (attemptId, deployed) => saveVault(attemptId, accountId, ownerEvm, deployed, perTradeLimit, dailyCap),
    );
    return send(row, created);
  });

  /** The plan that empties `old` into the new vault `to`, read from the chain now. */
  async function planMove(accountId: string, ownerAccountId: string, old: { contractId: string; address: Address }, to: { contractId: string }) {
    const [wallet, allowlist, ownerCards] = await Promise.all([
      chain.readWallet(old.address),
      chain.vaultAllowlist(old.address),
      db()
        .select({ action: cards.action })
        .from(cards)
        .where(and(eq(cards.ownerAccountId, accountId), inArray(cards.status, ["armed", "paused", "pending_allow"]))),
    ]);
    const held = wallet.tokens.filter((t) => t.balance > 0n);
    const ids = [...new Set([...allowlist, ...held.map((t) => t.tokenId), ...ownerCards.map((c) => c.action.tokenOut)])];
    const infos = new Map(await Promise.all(ids.map(async (id) => [id, await chain.getToken(id)] as const)));
    const receivable = new Map(
      await Promise.all(held.map(async (t) => [t.tokenId, await chain.canReceiveToken(ownerAccountId, t.tokenId).catch(() => false)] as const)),
    );
    return movePlan({
      from: { contractId: old.contractId },
      to,
      hbar: wallet.balance,
      allow: ids.map((id) => infos.get(id)!),
      held: held.map((t) => ({ token: infos.get(t.tokenId)!, units: t.balance })),
      canReceive: (id) => receivable.get(id) === true,
    });
  }

  const sendMove = (row: VaultRow, left: unknown[] = []) => ({ vault: presentVault(row, true), deployTx: row.deployTx, calls: row.moveCalls ?? [], left });

  /**
   * Replace a vault made before selling existed with a new one that can sell. The api deploys the new vault (the
   * operator pays) and answers the calls that move the owner's HBAR and tokens across; they are stored, so a reload
   * or a second click answers the same calls and nothing is deployed twice. From now on Alter trades from the new
   * vault; until the owner says the move is done, the worker leaves their cards alone.
   */
  app.post("/vault/upgrade", limited(deps, "vault"), async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const current = await requireVault(db(), accountId);
    if (current.moveCalls) return reply.send(sendMove(current));
    if ((await chain.vaultVersion(current.address as Address)) >= SELLING_VAULT_VERSION) {
      throw new HttpError(409, "Your vault can already sell.");
    }
    const charter = await latestCharter(db(), accountId);
    const limits = charter
      ? { perTradeLimit: charter.maxTradeAmount, dailyCap: charter.dailyCapAmount }
      : await chain.readWallet(current.address as Address).then((w) => ({ perTradeLimit: Number(w.perTradeLimit) / 1e8, dailyCap: Number(w.dailyCap) / 1e8 }));
    const old = { contractId: current.contractId, address: current.address as Address };
    let left: unknown[] = [];

    const { row } = await deployAndSave(
      accountId,
      current.ownerEvm,
      limits,
      async (tx) => {
        const now = await findVault(tx, accountId);
        return now && now.address !== current.address ? now : null;
      },
      async (attemptId, deployed) => {
        app.log.info({ accountId, from: old.contractId, ...deployed }, "vault upgraded");
        try {
          const plan = await planMove(accountId, current.ownerAccountId, old, { contractId: deployed.contractId });
          left = plan.left;
          const [saved] = await db().transaction(async (tx) => {
            const rows = await tx
              .update(vaults)
              .set({
                contractId: deployed.contractId,
                address: deployed.address,
                deployTx: deployed.txHash,
                previousContractId: old.contractId,
                previousAddress: old.address,
                moveCalls: plan.calls,
              })
              .where(and(eq(vaults.ownerAccountId, accountId), eq(vaults.address, old.address)))
              .returning();
            await tx.update(deployAttempts).set({ status: "saved", contractId: deployed.contractId, address: deployed.address }).where(eq(deployAttempts.id, attemptId));
            return rows;
          });
          if (!saved) throw new Error("the vault changed while the new one was deployed");
          clearStatusCache(accountId);
          return saved;
        } catch (err) {
          app.log.error({ err, accountId, ...deployed }, "vault upgraded but not saved");
          await setAttempt(attemptId, { status: "deployed", contractId: deployed.contractId, address: deployed.address }).catch(() => {});
          throw new HttpError(500, `Your new vault was deployed (${deployed.contractId}) but could not be saved. Try again: Alter picks it up without deploying another.`);
        }
      },
    );
    return reply.status(201).send(sendMove(row, left));
  });

  /** The owner signed the move (or chose to stop): Alter trades from the new vault again, and the old one is left behind. */
  app.post("/vault/upgrade/done", limited(deps, "vault"), async (req) => {
    const accountId = requireAccount(deps, req);
    const current = await requireVault(db(), accountId);
    const [row] = await db().update(vaults).set({ moveCalls: null }).where(eq(vaults.id, current.id)).returning();
    clearStatusCache(accountId);
    return { vault: presentVault(row!) };
  });
};
