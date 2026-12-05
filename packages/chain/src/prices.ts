import { PricePointSchema, type Network, type PricePoint } from "@alter/core";
import { SYNC_TOPIC } from "./abi.js";
import { findPair, spotPrice } from "./market.js";
import { consensusToIso, getToken, mirrorGet } from "./mirror.js";

/** The mirror node refuses a topic search over more than 7 days, so the range is read in windows. */
const WINDOW_SEC = 7 * 24 * 3600 - 1;
/** Ranges longer than this are cut to the most recent part. */
export const PRICE_MAX_RANGE_DAYS = 60;
/** At most this many points are returned (the most recent ones): 100 per mirror call. */
export const PRICE_MAX_POINTS = 3000;

export interface MirrorLog {
  timestamp: string;
  index: number;
  data: string;
  topics: string[];
}

/** Reserves from the data of a Sync(uint112 reserve0, uint112 reserve1) log. */
export function decodeSync(data: string): [bigint, bigint] {
  const hex = data.replace(/^0x/, "");
  if (hex.length < 128) throw new Error("Sync log data is shorter than two words");
  return [BigInt(`0x${hex.slice(0, 64)}`), BigInt(`0x${hex.slice(64, 128)}`)];
}

/** One Sync log as a price point: HBAR per whole token, same formula as spotPrice. Null if a reserve is 0. */
export function syncToPrice(log: MirrorLog, hbarIsToken0: boolean, tokenDecimals: number): PricePoint | null {
  const [r0, r1] = decodeSync(log.data);
  if (r0 === 0n || r1 === 0n) return null;
  const price = spotPrice(hbarIsToken0 ? r0 : r1, hbarIsToken0 ? r1 : r0, tokenDecimals);
  return { at: consensusToIso(log.timestamp), price };
}

/** Sync logs (any order) as a series, oldest first. Of several logs in one transaction the last one counts. */
export function syncLogsToPrices(logs: MirrorLog[], hbarIsToken0: boolean, tokenDecimals: number): PricePoint[] {
  const last = new Map<string, MirrorLog>();
  for (const log of logs) {
    const seen = last.get(log.timestamp);
    if (!seen || log.index > seen.index) last.set(log.timestamp, log);
  }
  return [...last.values()]
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
    .map((log) => syncToPrice(log, hbarIsToken0, tokenDecimals))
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

/**
 * HBAR price of one whole token over time, from the Sync logs of its SaucerSwap V1 HBAR pool.
 * Reads backwards from `range.to` in 7-day windows and stops at PRICE_MAX_RANGE_DAYS or
 * `maxPoints` (default PRICE_MAX_POINTS), so a busy pool gives its most recent points.
 */
export async function readPoolPriceSeries(
  tokenId: string,
  network: Network,
  range: { from: Date; to: Date },
  opts: { maxPoints?: number } = {},
): Promise<PriceSeries> {
  const maxPoints = opts.maxPoints ?? PRICE_MAX_POINTS;
  const token = await getToken(tokenId, network);
  const { pair, hbarIsToken0 } = await findPair(token, network);
  const end = Math.floor(range.to.getTime() / 1000) + 1;
  const wanted = Math.floor(range.from.getTime() / 1000);
  const start = Math.max(wanted, end - PRICE_MAX_RANGE_DAYS * 24 * 3600);
  let truncated = start > wanted;
  let covered = start;

  const logs: MirrorLog[] = [];
  outer: for (let hi = end; hi > start; hi -= WINDOW_SEC) {
    const lo = Math.max(start, hi - WINDOW_SEC);
    let path: string | null =
      `/api/v1/contracts/${pair}/results/logs?topic0=${SYNC_TOPIC}&timestamp=gte:${lo}&timestamp=lt:${hi}&limit=100&order=desc`;
    while (path) {
      const page: { logs: MirrorLog[]; links: { next: string | null } } = await mirrorGet(path, network, 3);
      logs.push(...page.logs);
      if (logs.length >= maxPoints) {
        truncated = true;
        covered = Math.floor(Number(logs[logs.length - 1]!.timestamp));
        break outer;
      }
      path = page.links.next;
    }
  }
  const points = syncLogsToPrices(logs, hbarIsToken0, token.decimals)
    .slice(-maxPoints)
    .map((p) => PricePointSchema.parse(p));
  // When the series was cut, it starts at its first kept point, not at the oldest log read.
  const from = truncated && points[0] ? points[0].at : new Date(covered * 1000).toISOString();
  return { points, truncated, from, to: range.to.toISOString() };
}

/** The points of readPoolPriceSeries, oldest first. Long ranges are cut to the most recent part (see there). */
export async function readPoolPrices(tokenId: string, network: Network, range: { from: Date; to: Date }): Promise<PricePoint[]> {
  return (await readPoolPriceSeries(tokenId, network, range)).points;
}
