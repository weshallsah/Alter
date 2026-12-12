import { publicClient, type Address, type ChainClient } from "./env.js";

/** Blocks per eth_getLogs request. The public Base Sepolia endpoint refuses more than 200; BASE_LOGS_MAX_RANGE raises it for a better provider. */
export const defaultLogRange = (): number => {
  const n = Number(process.env.BASE_LOGS_MAX_RANGE);
  return Number.isInteger(n) && n > 0 ? n : 200;
};

/** The block range a provider says it allows, from its error message ("eth_getLogs is limited to a 200 range"); null when the error is not about the range. Pure. */
export function rangeLimitFrom(err: unknown): number | null {
  const text = err instanceof Error ? `${err.message} ${(err as { details?: string }).details ?? ""}` : String(err);
  const patterns = [/limited to (?:a )?(\d+)(?: block)? range/i, /max(?:imum)? (?:block )?range(?: is| of)?:? (\d+)/i, /max(?:imum)? (\d+) blocks?/i, /range (?:of|is) (\d+) blocks/i];
  const n = Number(patterns.map((re) => re.exec(text)?.[1]).find((v) => v !== undefined));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export interface ChunkOptions {
  /** Blocks per request. Default defaultLogRange(). */
  maxRange?: number;
  /** Requests in flight at once. Default 6. */
  concurrency?: number;
}

/**
 * Run `fetchRange` over [from, to] in windows of at most `maxRange` blocks, a few at a time, and join the
 * results oldest window first. A window the provider refuses as too wide is cut to the size it names.
 * `fetchRange` takes inclusive bounds. Pure apart from what `fetchRange` does.
 */
export async function getLogsChunked<T>(
  fetchRange: (from: bigint, to: bigint) => Promise<T[]>,
  from: bigint,
  to: bigint,
  opts: ChunkOptions = {},
): Promise<T[]> {
  if (to < from) return [];
  let size = BigInt(opts.maxRange ?? defaultLogRange());
  const queue: { lo: bigint; hi: bigint }[] = [];
  const addWindows = (lo: bigint, hi: bigint, step: bigint) => {
    for (let a = lo; a <= hi; a += step) queue.push({ lo: a, hi: a + step - 1n > hi ? hi : a + step - 1n });
  };
  addWindows(from, to, size);
  const done: { lo: bigint; items: T[] }[] = [];
  const worker = async () => {
    for (;;) {
      const w = queue.shift();
      if (!w) return;
      try {
        done.push({ lo: w.lo, items: await fetchRange(w.lo, w.hi) });
      } catch (err) {
        const limit = rangeLimitFrom(err);
        const width = w.hi - w.lo + 1n;
        if (limit !== null && BigInt(limit) < width) {
          size = BigInt(limit);
          addWindows(w.lo, w.hi, size);
        } else throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 6 }, worker));
  return done.sort((a, b) => (a.lo < b.lo ? -1 : 1)).flatMap((d) => d.items);
}

const deployBlocks = new Map<string, bigint>();

/** The public RPC drops old state and blocks ("pruned history unavailable"): such a block is older than anything it still serves. */
export const isPrunedError = (err: unknown): boolean => /pruned|history unavailable|state.{0,20}(not available|unavailable)|missing trie node|block.{0,20}not found/i.test(String((err as Error)?.message ?? err));

/**
 * The block a contract was created in, by binary search over eth_getCode (the node must serve old state, which
 * Base Sepolia's public endpoint does). Cached. Throws when the address has no code now.
 */
export async function findDeployBlock(address: string, client: ChainClient = publicClient()): Promise<bigint> {
  const key = address.toLowerCase();
  const hit = deployBlocks.get(key);
  if (hit !== undefined) return hit;
  const has = async (blockNumber: bigint) => {
    try {
      const code = await client.getCode({ address: key as Address, blockNumber });
      return !!code && code !== "0x";
    } catch (err) {
      // A block the node has pruned is older than the contract (a vault is made recently), so the contract is not there yet.
      if (isPrunedError(err)) return false;
      throw err;
    }
  };
  let hi = await client.getBlockNumber();
  if (!(await has(hi))) throw new Error(`${address} has no contract code`);
  let lo = 0n;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (await has(mid)) hi = mid;
    else lo = mid + 1n;
  }
  deployBlocks.set(key, lo);
  return lo;
}

const timestampCache = new Map<bigint, number>();
const TIMESTAMP_CACHE_MAX = 20_000;

/** Forget remembered block timestamps (tests). */
export const clearBlockTimestampCache = () => timestampCache.clear();

/** Unix seconds of each block, read once per distinct block (and remembered), a few requests at a time. */
export async function blockTimestamps(client: ChainClient, blocks: Iterable<bigint>, concurrency = 8): Promise<Map<bigint, number>> {
  const out = new Map<bigint, number>();
  const todo: bigint[] = [];
  for (const b of new Set(blocks)) {
    const hit = timestampCache.get(b);
    if (hit !== undefined) out.set(b, hit);
    else todo.push(b);
  }
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
      while (next < todo.length) {
        const blockNumber = todo[next++]!;
        const ts = Number((await client.getBlock({ blockNumber })).timestamp);
        out.set(blockNumber, ts);
        if (timestampCache.size >= TIMESTAMP_CACHE_MAX) timestampCache.clear();
        timestampCache.set(blockNumber, ts);
      }
    }),
  );
  return out;
}

/** The last block mined at or before `unixSeconds` (block 0 when the chain is younger), by binary search. */
export async function blockAtOrBefore(client: ChainClient, unixSeconds: number): Promise<bigint> {
  let hi = await client.getBlockNumber();
  const ts = async (blockNumber: bigint) => {
    try {
      return Number((await client.getBlock({ blockNumber })).timestamp);
    } catch (err) {
      // A pruned block is older than every block the node still serves, so it is before `unixSeconds` for any time the node can answer for.
      if (isPrunedError(err)) return Number.NEGATIVE_INFINITY;
      throw err;
    }
  };
  const headTs = await ts(hi);
  if (headTs <= unixSeconds) return hi;
  let lo = 0n;
  // Blocks come about every 2 s on Base: guess from the head, check a window around the guess, and bisect inside it
  // (a handful of calls instead of ~27). A guess that does not bracket the time falls back to the whole range.
  const guess = hi - BigInt(Math.max(0, Math.ceil((headTs - unixSeconds) / 2)));
  const pad = 3000n;
  const gLo = guess > pad ? guess - pad : 0n;
  const gHi = guess + pad < hi ? guess + pad : hi;
  if (gLo > 0n && (await ts(gLo)) <= unixSeconds) lo = gLo;
  if (gHi < hi && (await ts(gHi)) > unixSeconds) hi = gHi - 1n;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if ((await ts(mid)) <= unixSeconds) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}
