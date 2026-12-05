import { safeTokenSymbol } from "@alter/core";
import { hashscanAccount, hashscanContract, hashscanTopic, type Address } from "@alter/chain";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { chainOf, type ChainOps } from "../chain.js";
import { requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, latestCharter, type VaultRow } from "../vaults.js";

const { workerStatus } = schema;

// The dashboard polls every 3 seconds; this keeps that from hammering the mirror node.
const CACHE_MS = 2500;
const cache = new Map<string, { at: number; value: unknown }>();
/** Forget the cached status of one account, or of everyone. */
export const clearStatusCache = (accountId?: string) => {
  if (accountId) cache.delete(accountId);
  else cache.clear();
};

const hbar = (tinybar: bigint | number) => Number(tinybar) / 1e8;

async function readChain(chain: ChainOps, vault: VaultRow | null) {
  const agentId = process.env.AGENT_ACCOUNT_ID;
  const topicId = process.env.HCS_TOPIC_ID;

  let wallet = null;
  if (vault) {
    const w = await chain.readWallet(vault.address as Address);
    const tokens = await Promise.all(
      w.tokens.map(async (t) => {
        const info = await chain.getToken(t.tokenId);
        const amount = Number(t.balance) / 10 ** info.decimals;
        const priceHbar = await chain.priceHbar(t.tokenId);
        return {
          tokenId: t.tokenId,
          symbol: safeTokenSymbol(info.symbol, t.tokenId),
          amount,
          priceHbar,
          valueHbar: priceHbar === null ? null : amount * priceHbar,
        };
      }),
    );
    wallet = {
      address: w.address,
      contractId: w.contractId,
      url: hashscanContract(w.contractId),
      balanceHbar: hbar(w.balance),
      paused: w.paused,
      perTradeLimit: hbar(w.perTradeLimit),
      dailyCap: hbar(w.dailyCap),
      spentToday: hbar(w.spentToday),
      /** True while the vault still names Alter's agent; false after a revoke. */
      agentActive: !/^0x0{40}$/i.test(w.agent),
      tokens,
    };
  }
  return {
    wallet,
    agent: agentId ? { accountId: agentId, url: hashscanAccount(agentId), balanceHbar: hbar(await chain.accountBalance(agentId)) } : null,
    topic: topicId ? { topicId, url: hashscanTopic(topicId) } : null,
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
      chainError = "Could not read Hedera testnet (mirror node) just now.";
    }

    const [worker = null] = await db.select().from(workerStatus).where(eq(workerStatus.id, 1));
    const charter = await latestCharter(db, accountId);

    const value = {
      network: "testnet",
      /** Where the limits are enforced: the vault contract checks pause, allowlist, per-trade limit and daily cap. */
      enforcement: "on-chain",
      /** How an approved ask is executed: the owner signs a transaction the agent scheduled. */
      approvalPath: "scheduled-transaction",
      llmConfigured: Boolean(deps.extract ?? deps.word),
      chainError,
      ...(chainState ?? { wallet: null, agent: null, topic: null }),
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
