import type { Address } from "@alter/chain";
import { VaultInputSchema, type Me } from "@alter/core";
import { schema } from "@alter/db";
import { and, count, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { findVault, latestCharter, presentVault, saveCharter, toWei, type VaultRow } from "../vaults.js";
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

export const vaultRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  app.get("/me", async (req): Promise<Me> => {
    const accountId = requireAccount(deps, req);
    const vault = await findVault(requireDb(deps), accountId);
    return {
      accountId: accountId as `0x${string}`,
      evmAddress: accountId as `0x${string}`,
      vault: vault ? presentVault(vault) : null,
    };
  });

  type Deployed = { contractId: string; address: string; txHash: string; blockNumber?: bigint };
  const db = () => requireDb(deps);
  const setAttempt = (id: string, values: Partial<typeof deployAttempts.$inferInsert>) =>
    db().update(deployAttempts).set(values).where(eq(deployAttempts.id, id));

  /** Store the vault (and a first Charter) for a contract that is on chain. Short, and after the deploy. */
  async function saveVault(attemptId: string, accountId: string, ownerEvm: string, deployed: Deployed, perTradeLimit: number, dailyCap: number) {
    // Logged before the insert: if saving fails, this line is how the vault is found again.
    app.log.info({ accountId, ownerEvm, ...deployed, blockNumber: String(deployed.blockNumber ?? "") }, "vault deployed");
    try {
      const row = await db().transaction(async (tx) => {
        const [row] = await tx
          .insert(vaults)
          .values({ ownerAccountId: accountId, ownerEvm, contractId: deployed.contractId, address: deployed.address, deployTx: deployed.txHash, deployBlock: deployed.blockNumber ?? null })
          .returning();
        if (!(await latestCharter(tx, accountId))) {
          await saveCharter(tx, accountId, {
            allowedTokens: [],
            bannedTokens: [],
            maxTradeAmount: perTradeLimit,
            dailyCapAmount: dailyCap,
            maxSlippageBps: 100,
            statement: `Set when the vault was made: up to ${perTradeLimit} ETH per trade and ${dailyCap} ETH per day.`,
          });
        }
        await tx.update(deployAttempts).set({ status: "saved", contractId: deployed.contractId, address: deployed.address }).where(eq(deployAttempts.id, attemptId));
        return row!;
      });
      clearStatusCache(accountId);
      return row;
    } catch (err) {
      app.log.error({ err, accountId, ...deployed, blockNumber: String(deployed.blockNumber ?? "") }, "vault deployed but not saved");
      await setAttempt(attemptId, { status: "deployed", contractId: deployed.txHash, address: deployed.address }).catch(() => {});
      throw new HttpError(500, `Your vault was deployed (${deployed.contractId}) but could not be saved. Contact the operator with this ID.`);
    }
  }

  /**
   * Deploys a vault for `accountId` under the shared daily budget, one deploy at a time per account, and stores it
   * with `save`. A contract an earlier attempt deployed but could not store is stored now, never paid for twice
   * (such an attempt keeps the vault's address in `address` and the deploy transaction's hash in `contractId`).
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
      const address = orphan.address as Address;
      return { row: await save(orphan.id, { contractId: address, address, txHash: orphan.contractId ?? "" }), created: true };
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
      // Every attempt counts, saved or not: each one may have cost the operator ETH.
      const [today] = await tx
        .select({ n: count() })
        .from(deployAttempts)
        .where(gt(deployAttempts.startedAt, sql`now() - interval '1 day'`));
      if ((today?.n ?? 0) >= maxPerDay) {
        throw new HttpError(429, `Alter has already made ${maxPerDay} vaults in the last 24 hours, its daily limit on Base Sepolia. Try again later.`);
      }
      const [attempt] = await tx.insert(deployAttempts).values({ accountId }).returning({ id: deployAttempts.id });
      return { attemptId: attempt!.id };
    });
    if ("raced" in reserved) return { row: reserved.raced, created: false };
    const { attemptId } = reserved;

    let deployed: Deployed;
    try {
      deployed = await chain.deployVault({ owner: ownerEvm as Address, perTradeLimit: toWei(limits.perTradeLimit), dailyCap: toWei(limits.dailyCap) });
    } catch (err) {
      // An HttpError is raised before anything is sent (missing deploy env), so it spends none of the budget.
      if (err instanceof HttpError) {
        await db().delete(deployAttempts).where(eq(deployAttempts.id, attemptId));
        throw err;
      }
      await setAttempt(attemptId, { status: "failed" });
      app.log.error(err);
      throw new HttpError(502, "The vault could not be deployed on Base Sepolia. Nothing was saved; try again.");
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
    const ownerEvm = accountId;
    const { row, created } = await deployAndSave(
      accountId,
      ownerEvm,
      { perTradeLimit, dailyCap },
      (tx) => findVault(tx, accountId),
      (attemptId, deployed) => saveVault(attemptId, accountId, ownerEvm, deployed, perTradeLimit, dailyCap),
    );
    return send(row, created);
  });
};
