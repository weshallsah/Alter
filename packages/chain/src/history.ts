import { readFileSync } from "node:fs";
import { decodeFunctionData } from "viem";
import { BASE_TOKEN, PricePointSchema, TradeSchema, type Network, type PricePoint, type Trade } from "@alter/core";
import { routerSwapAbi, SWAP_TOPIC } from "./abi.js";
import { NoPoolError } from "./market.js";
import { addressToId, consensusToIso, getToken, idToAddress, mirrorGet, txIdFromMirror } from "./mirror.js";
import { NETWORKS } from "./networks.js";
import { readPoolPriceSeries } from "./prices.js";
import { demoMode } from "./env.js";

const RETRIES = 3;
/** Pages of 100 transactions read per transaction type, at most. */
const MAX_PAGES = 30;
/** Without `from`, history is read this far back. The mirror node pages in 60-day steps. */
export const HISTORY_LOOKBACK_DAYS = 365;
/** Memo that scripts/seed-history.ts puts on every swap it makes for the owner: seeded demo data. */
export const SEED_MEMO = "alter:seeded-demo-data";
const DETAIL_CONCURRENCY = 4;
/** getHistory reads prices for at most this many tokens (the most traded ones). */
const MAX_PRICED_TOKENS = 6;
/** Swaps sent through a JSON-RPC relay (EVM wallets) are ETHEREUMTRANSACTION; SDK and HashPack ones CONTRACTCALL. */
const TX_TYPES = ["CONTRACTCALL", "ETHEREUMTRANSACTION"];

/** One entry of /api/v1/transactions: only the fields used. */
export interface MirrorTx {
  consensus_timestamp: string;
  entity_id: string | null;
  nonce: number;
  result: string;
  transaction_id: string;
  memo_base64?: string;
}

/** /api/v1/contracts/{id}/results/{timestamp}: only the fields used. */
export interface MirrorContractResult {
  from: string;
  function_parameters: string;
  logs: { address: string; data: string; topics: string[]; index: number }[];
}

export interface ParsedSwap {
  tokenIn: string;
  tokenOut: string;
  /** Smallest units (tinybars for HBAR). */
  rawIn: bigint;
  rawOut: bigint;
}

const word = (data: string, i: number) => BigInt(`0x${data.replace(/^0x/, "").slice(i * 64, (i + 1) * 64) || "0"}`);

/**
 * A V1 router call as a swap, or null if it is not one (add liquidity and so on).
 * The tokens come from the call's path; the amounts from the pairs' Swap logs (what
 * went into the first pair and came out of the last), which holds for every swap function.
 */
export function parseSwap(result: MirrorContractResult, whbarTokens: string[]): ParsedSwap | null {
  let path: readonly string[];
  try {
    const call = decodeFunctionData({ abi: routerSwapAbi, data: result.function_parameters as `0x${string}` });
    path = call.args.find((a) => Array.isArray(a)) as readonly string[];
  } catch {
    return null;
  }
  const swaps = result.logs.filter((l) => l.topics[0] === SWAP_TOPIC).sort((a, b) => a.index - b.index);
  if (path.length < 2 || swaps.length === 0) return null;
  const name = (address: string) => {
    const id = addressToId(address);
    return id && whbarTokens.includes(id) ? BASE_TOKEN : id;
  };
  const tokenIn = name(path[0]!);
  const tokenOut = name(path[path.length - 1]!);
  // Swap data: amount0In, amount1In, amount0Out, amount1Out. Only one side of each pair is non-zero.
  const first = swaps[0]!.data;
  const last = swaps[swaps.length - 1]!.data;
  const rawIn = word(first, 0) + word(first, 1);
  const rawOut = word(last, 2) + word(last, 3);
  if (!tokenIn || !tokenOut || tokenIn === tokenOut || rawIn === 0n || rawOut === 0n) return null;
  return { tokenIn, tokenOut, rawIn, rawOut };
}

/** Whole-unit amounts, ISO time and "0.0.x@seconds.nanos" ID. HBAR has 8 decimals. */
export function toTrade(swap: ParsedSwap, decimalsIn: number, decimalsOut: number, tx: MirrorTx): Trade {
  return TradeSchema.parse({
    ts: consensusToIso(tx.consensus_timestamp),
    tokenIn: swap.tokenIn,
    tokenOut: swap.tokenOut,
    amountIn: Number(swap.rawIn) / 10 ** decimalsIn,
    amountOut: Number(swap.rawOut) / 10 ** decimalsOut,
    txId: txIdFromMirror(tx.transaction_id),
  });
}

/** Top-level successful calls to a V1 router among a page of an account's transactions. */
export function routerCalls(txs: MirrorTx[], routers: string[]): MirrorTx[] {
  return txs.filter((t) => t.nonce === 0 && t.result === "SUCCESS" && t.entity_id !== null && routers.includes(t.entity_id));
}

async function mapLimit<A, B>(items: A[], limit: number, fn: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export interface HistoryOptions {
  /** Most trades to return (the most recent ones). Default 200. */
  limit?: number;
  /** Default: HISTORY_LOOKBACK_DAYS before `to`. */
  from?: Date;
  to?: Date;
  /** Called with each returned trade's transaction memo, when it has one. */
  onMemo?: (txId: string, memo: string) => void;
}

/**
 * An account's SaucerSwap V1 swaps from the mirror node, oldest first. Read-only; works on
 * testnet and mainnet. Only direct calls to a V1 router count: swaps made through another
 * contract (a wallet contract, an aggregator) and V2 swaps are not included.
 */
export async function readSwapHistory(accountId: string, network: Network, opts: HistoryOptions = {}): Promise<Trade[]> {
  const cfg = NETWORKS[network];
  const limit = opts.limit ?? 200;
  const to = opts.to ?? new Date();
  const from = opts.from ?? new Date(to.getTime() - HISTORY_LOOKBACK_DAYS * 86_400_000);
  const account = await mirrorGet<{ evm_address: string }>(`/api/v1/accounts/${accountId}?transactions=false`, network, RETRIES);
  const senders = [idToAddress(accountId), account.evm_address.toLowerCase()];

  const lists = await Promise.all(
    TX_TYPES.map(async (type) => {
      const found: MirrorTx[] = [];
      let path: string | null =
        `/api/v1/transactions?account.id=${accountId}&transactiontype=${type}&result=success&limit=100&order=desc` +
        `&timestamp=gte:${Math.floor(from.getTime() / 1000)}&timestamp=lte:${Math.ceil(to.getTime() / 1000)}`;
      // The mirror node answers in 60-day steps, so an empty page with a next link is normal.
      for (let page = 0; path && page < MAX_PAGES && found.length < limit; page++) {
        const body: { transactions: MirrorTx[]; links: { next: string | null } } = await mirrorGet(path, network, RETRIES);
        found.push(...routerCalls(body.transactions, cfg.v1Routers));
        path = body.links.next;
      }
      return found;
    }),
  );
  const calls = lists.flat().sort((a, b) => Number(b.consensus_timestamp) - Number(a.consensus_timestamp)).slice(0, limit);

  const trades = await mapLimit(calls, DETAIL_CONCURRENCY, async (tx) => {
    const result = await mirrorGet<MirrorContractResult>(
      `/api/v1/contracts/${tx.entity_id}/results/${tx.consensus_timestamp}`,
      network,
      RETRIES,
    );
    // account.id also matches transactions that only paid this account: keep its own calls.
    if (!senders.includes(result.from.toLowerCase())) return null;
    const swap = parseSwap(result, cfg.whbarTokens);
    if (!swap) return null;
    const decimals = (id: string) => (id === BASE_TOKEN ? 8 : getToken(id, network).then((t) => t.decimals));
    const trade = toTrade(swap, await decimals(swap.tokenIn), await decimals(swap.tokenOut), tx);
    if (tx.memo_base64 && opts.onMemo) opts.onMemo(trade.txId, Buffer.from(tx.memo_base64, "base64").toString("utf8"));
    return trade;
  });
  return trades.filter((t): t is Trade => t !== null).sort((a, b) => a.ts.localeCompare(b.ts));
}

// ---------- Sample fallback ----------

export interface SampleHistory {
  label: string;
  trades: Trade[];
  prices: Record<string, PricePoint[]>;
}

/** The labelled sample in samples/history.sample.json: real testnet data saved once, not a live read. */
export function loadSampleHistory(): SampleHistory {
  const raw = JSON.parse(readFileSync(new URL("../samples/history.sample.json", import.meta.url), "utf8")) as {
    label: string;
    tokenId: string;
    trades: unknown[];
    prices: unknown[];
  };
  return {
    label: raw.label,
    trades: raw.trades.map((t) => TradeSchema.parse(t)),
    prices: { [raw.tokenId]: raw.prices.map((p) => PricePointSchema.parse(p)) },
  };
}

export interface History {
  source: "live" | "sample";
  /** Set for the sample. */
  label?: string;
  trades: Trade[];
  pricesByToken: Record<string, PricePoint[]>;
  /** The period the prices were asked for. */
  from: string;
  to: string;
  /** Anything the caller should show: no swaps, a cut price series, a token with no pool. */
  note?: string;
  /** Trades made by scripts/seed-history.ts (they carry SEED_MEMO): seeded demo data, not real trading. */
  seededTxIds: string[];
}

/**
 * Trades plus the pool price series of every token traded, from 24 h before the first trade
 * to 1 h after the last. `opts.sample`, or ALTER_HISTORY_SOURCE=sample with ALTER_DEMO on, returns the labelled
 * sample instead. A failed live read throws: falling back is the caller's decision.
 */
export async function getHistory(
  accountId: string,
  network: Network,
  opts: HistoryOptions & { sample?: boolean } = {},
): Promise<History> {
  if (opts.sample || (process.env.ALTER_HISTORY_SOURCE === "sample" && demoMode())) {
    const sample = loadSampleHistory();
    const times = [...sample.trades.map((t) => t.ts), ...Object.values(sample.prices).flat().map((p) => p.at)].sort();
    return {
      source: "sample",
      label: sample.label,
      trades: sample.trades,
      pricesByToken: sample.prices,
      from: times[0]!,
      to: times[times.length - 1]!,
      seededTxIds: [],
    };
  }

  let trades: Trade[];
  const seededTxIds: string[] = [];
  try {
    trades = await readSwapHistory(accountId, network, {
      ...opts,
      onMemo: (txId, memo) => {
        if (memo === SEED_MEMO) seededTxIds.push(txId);
      },
    });
  } catch (err) {
    throw new Error(`could not read the swap history of ${accountId} on ${network}: ${(err as Error).message}`);
  }
  if (trades.length === 0) {
    const to = opts.to ?? new Date();
    const from = opts.from ?? new Date(to.getTime() - HISTORY_LOOKBACK_DAYS * 86_400_000);
    return {
      source: "live",
      trades,
      pricesByToken: {},
      from: from.toISOString(),
      to: to.toISOString(),
      note: `no direct SaucerSwap V1 swaps found for ${accountId} on ${network} in this period`,
      seededTxIds,
    };
  }

  const range = {
    from: new Date(Date.parse(trades[0]!.ts) - 24 * 3_600_000),
    to: new Date(Date.parse(trades[trades.length - 1]!.ts) + 3_600_000),
  };
  const counts = new Map<string, number>();
  for (const t of trades) {
    for (const id of [t.tokenIn, t.tokenOut]) if (id !== BASE_TOKEN) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const tokens = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const notes: string[] = [];
  if (tokens.length > MAX_PRICED_TOKENS) notes.push(`prices read for the ${MAX_PRICED_TOKENS} most traded of ${tokens.length} tokens`);

  const pricesByToken: Record<string, PricePoint[]> = {};
  for (const tokenId of tokens.slice(0, MAX_PRICED_TOKENS)) {
    try {
      const series = await readPoolPriceSeries(tokenId, network, range);
      pricesByToken[tokenId] = series.points;
      if (series.truncated) notes.push(`prices of ${tokenId} start at ${series.from} (series cut to the most recent part)`);
    } catch (err) {
      if (!(err instanceof NoPoolError)) {
        throw new Error(`could not read the pool prices of ${tokenId} on ${network}: ${(err as Error).message}`);
      }
      pricesByToken[tokenId] = [];
      notes.push(err.message);
    }
  }
  return {
    source: "live",
    trades,
    pricesByToken,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    ...(notes.length ? { note: notes.join("; ") } : {}),
    seededTxIds,
  };
}
