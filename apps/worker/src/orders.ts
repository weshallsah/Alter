import { SELLING_VAULT_VERSION, TX_STATUS_UNKNOWN, type Address } from "@alter/chain";
import { sameTokenId } from "@alter/core";
import { schema } from "@alter/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { LockLost, type AgentDeps, type ChainOps } from "./agent.js";
import { revertWords } from "./revert-words.js";

const { chatOrders, charters, vaults } = schema;
type OrderRow = typeof chatOrders.$inferSelect;

/** A confirmed order the worker has not picked up after this long is dropped: the price the owner saw is stale. */
export const ORDER_MAX_WAIT_MS = 2 * 60_000;
/** A send that left no transaction ID and no transaction with its memo after this long was never sent. */
export const ORDER_UNSENT_AFTER_MS = 5 * 60_000;
/** A sent trade the mirror node still does not know after this long is counted as not having run. */
export const ORDER_NOT_FOUND_AFTER_MS = 15 * 60_000;
/** Slippage used when the owner has no Charter yet: 1%, as the api quotes it. */
const DEFAULT_SLIPPAGE_BPS = 100;
const ZERO_ADDRESS = /^0x0{40}$/i;
const NOTHING = "Nothing was traded.";

export const orderMemo = (id: string) => `alter order ${id}`;

/** "1.5" with 8 decimals -> 150000000n, without floating point. Null when it is not a plain number of that precision. */
export function toUnits(amount: string, decimals: number): bigint | null {
  if (!/^\d+(\.\d+)?$/.test(amount)) return null;
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

const hb = (tinybar: bigint) => {
  const s = tinybar.toString().padStart(9, "0");
  const frac = s.slice(-8).replace(/0+$/, "");
  return frac ? `${s.slice(0, -8)}.${frac}` : s.slice(0, -8);
};

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The trades owners confirmed in the chat for the agent to send (rows the api wrote). Runs inside the tick,
 * under its lock. Everything the api checked is checked again on fresh state, and the vault checks it a
 * third time on chain: paused, agent key, allowed token, per-trade limit and daily cap.
 */
export async function runOrders(deps: AgentDeps, chain: ChainOps, now: Date): Promise<void> {
  await settle(deps, chain, now);
  const pending = await deps.db.select().from(chatOrders).where(eq(chatOrders.status, "pending")).orderBy(asc(chatOrders.createdAt)).limit(20);
  for (const order of pending) {
    try {
      await send(deps, chain, order, now);
    } catch (err) {
      // LockLost and anything unexpected: the tick handles the first; the order stays as it is for the next tick.
      if (err instanceof LockLost) throw err;
      deps.log(`order ${order.id.slice(0, 8)} failed: ${messageOf(err)}`);
    }
  }
}

async function finish(deps: AgentDeps, order: OrderRow, set: Partial<OrderRow>): Promise<void> {
  await deps.db.update(chatOrders).set({ ...set, settledAt: new Date() }).where(eq(chatOrders.id, order.id));
  deps.log(`order ${order.id.slice(0, 8)} ${set.status}${set.error ? `: ${set.error}` : set.txId ? `: ${set.txId}` : ""}`);
}

const fail = (deps: AgentDeps, order: OrderRow, why: string) => finish(deps, order, { status: "failed", error: `${why} ${NOTHING}` });

/** Orders a previous tick left open: sent with no receipt, or caught mid-send by a crash. */
async function settle(deps: AgentDeps, chain: ChainOps, now: Date): Promise<void> {
  const open = await deps.db.select().from(chatOrders).where(inArray(chatOrders.status, ["sending", "unknown"])).orderBy(asc(chatOrders.createdAt)).limit(20);
  for (const order of open) {
    const sentAt = order.sentAt ?? order.createdAt;
    const age = now.getTime() - sentAt.getTime();
    try {
      const found = order.txId
        ? await chain.getTransactionResult(order.txId)
        : await chain.findTransactionByMemo(deps.config.agentId, orderMemo(order.id), new Date(sentAt.getTime() - 60_000), new Date(sentAt.getTime() + ORDER_UNSENT_AFTER_MS));
      if (found) {
        if (found.status === "SUCCESS") await finish(deps, order, { status: "done", txId: found.txId, txStatus: found.status });
        else await finish(deps, order, { status: "failed", txId: found.txId, txStatus: found.status, error: revertWords(undefined, found.status) });
      } else if (age > (order.txId ? ORDER_NOT_FOUND_AFTER_MS : ORDER_UNSENT_AFTER_MS)) {
        await fail(deps, order, "The trade never reached Hedera.");
      }
    } catch (err) {
      deps.log(`could not read order ${order.id.slice(0, 8)}: ${messageOf(err)}`);
    }
  }
}

async function send(deps: AgentDeps, chain: ChainOps, order: OrderRow, now: Date): Promise<void> {
  const { db } = deps;
  if (now.getTime() - order.createdAt.getTime() > ORDER_MAX_WAIT_MS) return fail(deps, order, "The agent did not get to this trade in time.");
  const [vault] = await db.select().from(vaults).where(eq(vaults.ownerAccountId, order.ownerAccountId)).limit(1);
  if (!vault) return fail(deps, order, "You have no vault.");
  if (vault.moveCalls) return fail(deps, order, "Your funds are moving to a new vault.");
  const [charter] = await db.select().from(charters).where(eq(charters.ownerAccountId, order.ownerAccountId)).orderBy(desc(charters.version)).limit(1);
  if (charter?.bannedTokens.some((t) => sameTokenId(t, order.tokenId))) return fail(deps, order, `Your Charter bans ${order.tokenSymbol}.`);

  const address = vault.address as Address;
  const wallet = await chain.readWallet(address);
  if (ZERO_ADDRESS.test(wallet.agent)) return fail(deps, order, "You revoked the agent's key on your vault.");
  if (wallet.paused) return fail(deps, order, "Your vault is paused.");

  let pool;
  try {
    pool = await chain.getPool(order.tokenId);
  } catch (err) {
    return fail(deps, order, `There is no price for ${order.tokenSymbol} on SaucerSwap just now (${messageOf(err).slice(0, 120)}).`);
  }
  const buy = order.side === "buy";
  const amountIn = toUnits(order.amount, buy ? 8 : pool.token.decimals);
  if (amountIn === null || amountIn <= 0n) return fail(deps, order, "The amount could not be read.");

  let quoted: bigint;
  if (buy) {
    if (amountIn > wallet.balance) return fail(deps, order, `Your vault holds ${hb(wallet.balance)} HBAR, less than ${order.amount}.`);
    quoted = await chain.quoteHbarToToken(amountIn, pool.token.address);
  } else {
    if ((await chain.vaultVersion(address)) < SELLING_VAULT_VERSION) return fail(deps, order, "Your vault cannot sell yet. Upgrade it first.");
    const held = wallet.tokens.find((t) => sameTokenId(t.tokenId, order.tokenId))?.balance ?? 0n;
    if (amountIn > held) return fail(deps, order, `Your vault does not hold ${order.amount} ${order.tokenSymbol}.`);
    quoted = await chain.quoteTokenToHbar(amountIn, pool.token.address);
  }
  if (quoted <= 0n) return fail(deps, order, "SaucerSwap would give nothing for this trade.");
  // The HBAR the vault counts against the agent's limits: spent on a buy, received on a sell.
  const hbarMoved = buy ? amountIn : quoted;
  if (hbarMoved > wallet.perTradeLimit) return fail(deps, order, `${hb(hbarMoved)} HBAR is over the agent's per-trade limit of ${hb(wallet.perTradeLimit)} HBAR.`);
  if (wallet.spentToday + hbarMoved > wallet.dailyCap) return fail(deps, order, `The agent has traded ${hb(wallet.spentToday)} of its ${hb(wallet.dailyCap)} HBAR for today.`);
  const minOut = (quoted * BigInt(10_000 - (charter?.maxSlippageBps ?? DEFAULT_SLIPPAGE_BPS))) / 10_000n;

  // Before anything is sent, the tick lock must still be ours.
  await deps.fence?.();
  // Marked first: a crash after this leaves "sending", which settle() resolves by the memo, never a second send.
  const [mine] = await db
    .update(chatOrders)
    .set({ status: "sending", sentAt: new Date() })
    .where(and(eq(chatOrders.id, order.id), eq(chatOrders.status, "pending")))
    .returning();
  if (!mine) return;

  const tx = await (buy ? chain.swap : chain.sell)(deps.client, address, [pool.token.address, amountIn, minOut], orderMemo(order.id));
  if (tx.ok) return finish(deps, order, { status: "done", txId: tx.txId, txStatus: tx.status });
  if (tx.status === TX_STATUS_UNKNOWN) {
    await db.update(chatOrders).set({ status: "unknown", txId: tx.txId, txStatus: tx.status }).where(eq(chatOrders.id, order.id));
    deps.log(`order ${order.id.slice(0, 8)} sent as ${tx.txId}, result not known yet`);
    return;
  }
  return finish(deps, order, { status: "failed", txId: tx.txId, txStatus: tx.status, error: `${revertWords(tx.revert, tx.status)} ${NOTHING}` });
}
