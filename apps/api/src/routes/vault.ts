import { VaultInputSchema, type Me } from "@alter/core";
import { schema } from "@alter/db";
import { count, gt, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { findVault, latestCharter, presentVault, saveCharter, toTinybar } from "../vaults.js";
import { clearStatusCache } from "./status.js";

const { vaults } = schema;

/** Advisory lock namespaces: one per account for its deploy, one shared for the daily budget. */
const LOCK_ACCOUNT = 0x616c7476;
const LOCK_BUDGET = 0x616c7477;
export const DEFAULT_MAX_DEPLOYS_PER_DAY = 20;

function maxDeploysFromEnv(): number {
  const raw = process.env.MAX_DEPLOYS_PER_DAY;
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_DEPLOYS_PER_DAY;
}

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

  /** Deploy the user's AlterVault with the deployer key. The user signs nothing; the operator pays. */
  app.post("/vault", limited(deps, "vault"), async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const { perTradeLimit, dailyCap } = VaultInputSchema.parse(req.body);
    const db = requireDb(deps);

    const existing = await findVault(db, accountId);
    if (existing) return reply.status(200).send({ vault: presentVault(existing), deployTx: existing.deployTx, calls: [] });
    const ownerEvm = await evmAddressOf(accountId);
    const maxPerDay = deps.maxDeploysPerDay ?? maxDeploysFromEnv();

    const result = await db.transaction(async (tx) => {
      // One deploy at a time per account, across api processes: a double click must not pay for two vaults.
      const [mine] = (await tx.execute<{ ok: boolean }>(sql`SELECT pg_try_advisory_xact_lock(${LOCK_ACCOUNT}, hashtext(${accountId})) AS ok`)).rows;
      if (!mine?.ok) throw new HttpError(409, "Your vault is being deployed. Wait a moment and reload.");
      const raced = await findVault(tx, accountId);
      if (raced) return { row: raced, created: false };

      // Deploys from every account queue here, so the daily count cannot be overrun.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_BUDGET}, 0)`);
      const [today] = await tx
        .select({ n: count() })
        .from(vaults)
        .where(gt(vaults.createdAt, sql`now() - interval '1 day'`));
      if ((today?.n ?? 0) >= maxPerDay) {
        throw new HttpError(429, `Alter has already made ${maxPerDay} vaults in the last 24 hours, its daily limit on testnet. Try again later.`);
      }

      let deployed;
      try {
        deployed = await chain.deployVault({ owner: ownerEvm, perTradeLimit: toTinybar(perTradeLimit), dailyCap: toTinybar(dailyCap) });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        app.log.error(err);
        throw new HttpError(502, "The vault could not be deployed on Hedera testnet. Nothing was saved; try again.");
      }
      // Logged before the insert: if saving fails, this line is how the vault is found again.
      app.log.info({ accountId, ownerEvm, ...deployed }, "vault deployed");
      try {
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
        return { row: row!, created: true };
      } catch (err) {
        app.log.error({ err, accountId, ...deployed }, "vault deployed but not saved");
        throw new HttpError(500, `Your vault was deployed (${deployed.contractId}) but could not be saved. Contact the operator with this ID.`);
      }
    });
    clearStatusCache(accountId);
    return reply
      .status(result.created ? 201 : 200)
      .send({ vault: presentVault(result.row), deployTx: result.row.deployTx, calls: [] });
  });
};
