import { PricePointSchema, type PricePoint } from "@alter/core";
import { syncEvent } from "./abi.js";
import { publicClient, type Address, type ChainClient } from "./env.js";
import { blockAtOrBefore, blockTimestamps, getLogsChunked, type ChunkOptions } from "./logs.js";
import { findPair, spotPrice } from "./market.js";
import { getToken } from "./tokens.js";

/**
 * Ranges longer than this are cut to the most recent part. Three days is 130k blocks: about 650 requests on the
 * public endpoint (200 blocks each). A provider with a wider range (BASE_LOGS_MAX_RANGE) can pass `maxDays`.
 */
export const PRICE_MAX_RANGE_DAYS = 3;
/** At most this many points are returned (the most recent ones). */
export const PRICE_MAX_POINTS = 3000;

/** One Sync log: the pair's reserves after a swap, mint or burn. */
export interface SyncLog {
  blockNumber: bigint;
  logIndex: number;
  args: { reserve0: bigint; reserve1: bigint };
}

/** One Sync log as a price point: ETH per whole token, same formula as spotPrice. Null if a reserve is 0. Pure. */
export function syncToPrice(log: SyncLog, ethIsToken0: boolean, tokenDecimals: number, unixSeconds: number): PricePoint | null {
  const { reserve0, reserve1 } = log.args;
  if (reserve0 === 0n || reserve1 === 0n) return null;
  const price = spotPrice(ethIsToken0 ? reserve0 : reserve1, ethIsToken0 ? reserve1 : reserve0, tokenDecimals);
  return { at: new Date(unixSeconds * 1000).toISOString(), price };
}

/** Sync logs (any order) as a series, oldest first. Of several logs in one block the last one counts. Pure. */
export function syncLogsToPrices(logs: SyncLog[], ethIsToken0: boolean, tokenDecimals: number, timestamp: (blockNumber: bigint) => number): PricePoint[] {
  const last = new Map<bigint, SyncLog>();
  for (const log of logs) {
    const seen = last.get(log.blockNumber);
    if (!seen || log.logIndex > seen.logIndex) last.set(log.blockNumber, log);
  }
  return [...last.values()]
    .sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : 1))
    .map((log) => syncToPrice(log, ethIsToken0, tokenDecimals, timestamp(log.blockNumber)))
    .filter((p): p is PricePoint => p !== null);
}

export interface PriceSeries {
  points: PricePoint[];
  /** True when the range or the point count was cut: the series then covers only the most recent part. */
  truncated: boolean;
  /** What the series really covers. */
  from: string;
  to: string;
}

export interface PriceReadOptions extends ChunkOptions {
  maxPoints?: number;
  maxDays?: number;
  client?: ChainClient;
}

/** Sync logs already read, per pair, as one block interval: a repeat read, or one that only reaches a little further, asks the node for the new tail only. */
const syncCache = new Map<string, { lo: bigint; hi: bigint; logs: SyncLog[] }>();
export const clearSyncCache = () => {
  syncCache.clear();
  startBlocks.clear();
};

/** Start blocks by 10-minute bucket: the bucket's own start, a little earlier than asked (extra logs are harmless), found once instead of on every read (each lookup is ~15 slow RPC calls). */
const startBlocks = new Map<string, bigint>();
export async function startBlockCached(client: ChainClient, unixSeconds: number): Promise<bigint> {
  const bucket = Math.floor(unixSeconds / 600) * 600;
  const key = `${client.chain?.id ?? 0}:${bucket}`;
  const hit = startBlocks.get(key);
  if (hit !== undefined) return hit;
  const block = await blockAtOrBefore(client, bucket);
  if (startBlocks.size > 200) startBlocks.clear();
  startBlocks.set(key, block);
  return block;
}

export async function syncLogsCached(pair: string, from: bigint, to: bigint, fetch: (a: bigint, b: bigint) => Promise<SyncLog[]>): Promise<SyncLog[]> {
  if (to < from) return [];
  const hit = syncCache.get(pair);
  if (hit && from >= hit.lo) {
    if (to > hit.hi) {
      const tail = await fetch(hit.hi + 1n, to);
      hit.logs = [...hit.logs, ...tail];
      hit.hi = to;
    }
    return hit.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to);
  }
  const logs = await fetch(from, to);
  if (syncCache.size > 20) syncCache.clear();
  syncCache.set(pair, { lo: from, hi: to, logs });
  return logs;
}

/**
 * ETH price of one whole token over time, from the Sync logs of its Uniswap V2 WETH pool. Reads the most recent
 * `maxDays` (default PRICE_MAX_RANGE_DAYS) of the range and keeps at most `maxPoints` (default PRICE_MAX_POINTS) points.
 */
export async function readPoolPriceSeries(
  tokenId: string,
  range: { from: Date; to: Date },
  opts: PriceReadOptions = {},
): Promise<PriceSeries> {
  const client = opts.client ?? publicClient();
  const maxPoints = opts.maxPoints ?? PRICE_MAX_POINTS;
  const token = await getToken(tokenId, client);
  const { pair, ethIsToken0 } = await findPair(token, client);
  const toSec = Math.floor(range.to.getTime() / 1000);
  const wantedSec = Math.floor(range.from.getTime() / 1000);
  const startSec = Math.max(wantedSec, toSec - (opts.maxDays ?? PRICE_MAX_RANGE_DAYS) * 86_400);
  let truncated = startSec > wantedSec;
  const latest = await client.getBlockNumber();
  const toBlock = await blockAtOrBefore(client, toSec);
  const fromBlock = (await startBlockCached(client, startSec)) + 1n;
  // The clamp keeps a `to` in the future from asking for blocks that do not exist.
  const hi = toBlock > latest ? latest : toBlock;
  const logs = await syncLogsCached(pair.toLowerCase(), fromBlock, hi, (a, b) =>
    getLogsChunked(
      async (x, y) => {
        const found = await client.getLogs({ address: pair as Address, event: syncEvent, fromBlock: x, toBlock: y });
        return found.map((l) => ({ blockNumber: l.blockNumber, logIndex: l.logIndex, args: { reserve0: l.args.reserve0!, reserve1: l.args.reserve1! } }));
      },
      a,
      b,
      opts,
    ),
  );
  const times = await blockTimestamps(client, logs.map((l) => l.blockNumber));
  let points = syncLogsToPrices(logs, ethIsToken0, token.decimals, (b) => times.get(b)!).map((p) => PricePointSchema.parse(p)).filter((p) => Date.parse(p.at) / 1000 >= startSec);
  if (points.length > maxPoints) {
    points = points.slice(-maxPoints);
    truncated = true;
  }
  // When the series was cut, it starts at its first kept point, not at the start of the window.
  const from = truncated && points[0] ? points[0].at : new Date(startSec * 1000).toISOString();
  return { points, truncated, from, to: range.to.toISOString() };
}

/** The points of readPoolPriceSeries, oldest first. Long ranges are cut to the most recent part (see there). */
export async function readPoolPrices(tokenId: string, range: { from: Date; to: Date }, opts: PriceReadOptions = {}): Promise<PricePoint[]> {
  return (await readPoolPriceSeries(tokenId, range, opts)).points;
}
