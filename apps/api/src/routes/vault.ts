import { VaultInputSchema, type Me } from "@alter/core";
import { schema } from "@alter/db";
import type { FastifyPluginAsync } from "fastify";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { findVault, latestCharter, presentVault, saveCharter, toTinybar } from "../vaults.js";
import { clearStatusCache } from "./status.js";

const { vaults } = schema;

// An account's EVM address never changes, so one mirror read per account is enough.
const evmCache = new Map<string, `0x${string}`>();

export const vaultRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  // One deploy at a time per account: a double click must not pay for two vaults.
  const deploying = new Map<string, Promise<unknown>>();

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

  /** Deploy the user's AlterVault with the agent key. The user signs nothing; the operator pays. */
  app.post("/vault", limited(deps, "vault"), async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const { perTradeLimit, dailyCap } = VaultInputSchema.parse(req.body);
    const db = requireDb(deps);

    const existing = await findVault(db, accountId);
    if (existing) return reply.status(200).send({ vault: presentVault(existing), deployTx: existing.deployTx, calls: [] });
    if (deploying.has(accountId)) throw new HttpError(409, "Your vault is being deployed. Wait a moment and reload.");

    const run = (async () => {
      const ownerEvm = await evmAddressOf(accountId);
      let deployed;
      try {
        deployed = await chain.deployVault({ owner: ownerEvm, perTradeLimit: toTinybar(perTradeLimit), dailyCap: toTinybar(dailyCap) });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        app.log.error(err);
        throw new HttpError(502, "The vault could not be deployed on Hedera testnet. Nothing was saved; try again.");
      }
      return db.transaction(async (tx) => {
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
        return row!;
      });
    })();
    deploying.set(accountId, run);
    try {
      const row = await run;
      clearStatusCache(accountId);
      return reply.status(201).send({ vault: presentVault(row), deployTx: row.deployTx, calls: [] });
    } finally {
      deploying.delete(accountId);
    }
  });
};
