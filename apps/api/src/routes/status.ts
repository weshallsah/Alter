import { safeTokenSymbol } from "@alter/core";
import { basescanAddress, unitsToToken, weiToEth, type Address } from "@alter/chain";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf, type ChainOps } from "../chain.js";
import { requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, latestCharter, type VaultRow } from "../vaults.js";

const { workerStatus } = schema;

// The dashboard polls every 3 seconds; this keeps that from hammering the RPC node.
const CACHE_MS = 2500;
const cache = new Map<string, { at: number; value: unknown }>();
/** Forget the cached status of one account, or of everyone. */
export const clearStatusCache = (accountId?: string) => {
  if (accountId) cache.delete(accountId);
  else cache.clear();
};

async function readChain(chain: ChainOps, vault: VaultRow | null) {
  const agentAddress = process.env.AGENT_ADDRESS?.toLowerCase();

  let wallet = null;
  if (vault) {
    const w = await chain.readWallet(vault.address as Address);
    const tokens = await Promise.all(
      w.tokens.map(async (t) => {
        const info = await chain.getToken(t.tokenId);
        const amount = unitsToToken(t.balance, info.decimals);
        const priceEth = await chain.priceEth(t.tokenId);
        return {
          tokenId: t.tokenId,
          symbol: safeTokenSymbol(info.symbol, t.tokenId),
          amount,
          priceEth,
          valueEth: priceEth === null ? null : amount * priceEth,
        };
      }),
    );
    wallet = {
      address: w.address,
      contractId: w.address,
      url: basescanAddress(w.address),
      balanceEth: weiToEth(w.balance),
      paused: w.paused,
      perTradeLimit: weiToEth(w.perTradeLimit),
      dailyCap: weiToEth(w.dailyCap),
      spentToday: weiToEth(w.spentToday),
      /** True while the vault still names an agent; false after a revoke. */
      agentActive: !/^0x0{40}$/i.test(w.agent),
      tokens,
    };
  }
  return {
    wallet,
    agent: agentAddress ? { address: agentAddress, url: basescanAddress(agentAddress), balanceEth: weiToEth(await chain.accountBalance(agentAddress)) } : null,
  };
}

export const statusRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);

  /** Everything the app polls for the signed-in user: their vault, the agent, the worker heartbeat, their charter. */
  app.get("/status", async (req) => {
    const accountId = requireAccount(deps, req);
    const hit = cache.get(accountId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const db = requireDb(deps);
    const vault = await findVault(db, accountId);

    let chainState: Awaited<ReturnType<typeof readChain>> | null = null;
    let chainError: string | null = null;
    try {
      chainState = await readChain(chain, vault);
    } catch (err) {
      app.log.warn(err);
      chainError = "Could not read Base Sepolia just now.";
    }

    const [worker = null] = await db.select().from(workerStatus).where(eq(workerStatus.id, 1));
    const charter = await latestCharter(db, accountId);

    const value = {
      network: "base-sepolia",
      /** Where the limits are enforced: the vault contract checks pause, allowlist, per-trade limit and daily cap. */
      enforcement: "on-chain",
      /** How an approved ask is executed: the owner sends ownerSwap / ownerSell from their own wallet. */
      approvalPath: "owner-transaction",
      llmConfigured: Boolean(deps.extract ?? deps.word),
      chainError,
      ...(chainState ?? { wallet: null, agent: null }),
      // The worker's detail covers every vault (errors, counts), so only these fields leave the server.
      worker: worker
        ? {
            lastTickAt: worker.lastTickAt,
            secondsAgo: Math.round((Date.now() - worker.lastTickAt.getTime()) / 1000),
            ...(typeof worker.detail.configured === "boolean" ? { configured: worker.detail.configured } : {}),
          }
        : null,
      charter,
    };
    if (cache.size > 500) cache.clear();
    cache.set(accountId, { at: Date.now(), value });
    return value;
  });
};
