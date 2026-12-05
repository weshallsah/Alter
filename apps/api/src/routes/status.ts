import { safeTokenSymbol } from "@alter/core";
import {
  demoMode,
  getAccount,
  getPool,
  getToken,
  hashscanAccount,
  hashscanContract,
  hashscanTopic,
  networkName,
  readWallet,
  type Address,
} from "@alter/chain";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";

const { charters, workerStatus } = schema;

// The dashboard polls every 3 seconds; this keeps that from hammering the mirror node.
const CACHE_MS = 2500;
let cache: { at: number; value: unknown } | undefined;
export const clearStatusCache = () => {
  cache = undefined;
};

const hbar = (tinybar: bigint | number) => Number(tinybar) / 1e8;

async function readChain() {
  const walletAddress = process.env.SMART_WALLET_ADDRESS as Address | undefined;
  const agentId = process.env.AGENT_ACCOUNT_ID;
  const ownerId = process.env.OWNER_ACCOUNT_ID;
  const topicId = process.env.HCS_TOPIC_ID;

  let wallet = null;
  if (walletAddress) {
    const w = await readWallet(walletAddress);
    const tokens = await Promise.all(
      w.tokens.map(async (t) => {
        const info = await getToken(t.tokenId);
        const amount = Number(t.balance) / 10 ** info.decimals;
        const priceHbar = await getPool(t.tokenId)
          .then((p) => p.priceHbar)
          .catch(() => null);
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
      tokens,
    };
  }
  const account = async (id: string | undefined) =>
    id ? { accountId: id, url: hashscanAccount(id), balanceHbar: hbar((await getAccount(id)).balance.balance) } : null;
  return {
    wallet,
    agent: await account(agentId),
    owner: await account(ownerId),
    topic: topicId ? { topicId, url: hashscanTopic(topicId) } : null,
  };
}

export const statusRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  /** Everything the dashboard polls: wallet, accounts, worker heartbeat, current charter. */
  app.get("/status", async () => {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;

    let chain: Awaited<ReturnType<typeof readChain>> | null = null;
    let chainError: string | null = null;
    try {
      chain = await readChain();
    } catch (err) {
      app.log.warn(err);
      chainError = `Could not read Hedera ${networkName()} (mirror node) just now.`;
    }

    let worker = null;
    let charter = null;
    if (deps.db) {
      [worker = null] = await deps.db.select().from(workerStatus).where(eq(workerStatus.id, 1));
      [charter = null] = await deps.db.select().from(charters).orderBy(desc(charters.version)).limit(1);
    }

    const value = {
      network: networkName(),
      demo: demoMode(),
      /** Where the limits are enforced: the wallet contract checks pause, allowlist, per-trade limit and daily cap. */
      enforcement: "on-chain",
      /** How an approved ask is executed: the owner signs a transaction the agent scheduled. */
      approvalPath: "scheduled-transaction",
      ownerKeyInBackend: Boolean(deps.owner),
      llmConfigured: Boolean(deps.extract ?? deps.word),
      chainError,
      ...(chain ?? { wallet: null, agent: null, owner: null, topic: null }),
      worker: worker
        ? {
            lastTickAt: worker.lastTickAt,
            secondsAgo: Math.round((Date.now() - worker.lastTickAt.getTime()) / 1000),
            ...worker.detail,
          }
        : null,
      charter,
    };
    cache = { at: Date.now(), value };
    return value;
  });
};
