import { soldEvent, swappedEvent, tokenAllowedSetEvent } from "./abi.js";
import { publicClient, type Address, type ChainClient } from "./env.js";
import { findDeployBlock, getLogsChunked, type ChunkOptions } from "./logs.js";

/**
 * Blocks before the last scanned one that are read again on every incremental scan, so a shallow reorg
 * (a block replaced after it was scanned) is corrected. Re-saving the same (block, logIndex) is harmless.
 */
export const SCAN_OVERLAP_BLOCKS = 5n;

/** A vault event as stored. `args` holds bigints as decimal strings so it fits a JSON column. */
export interface VaultEvent {
  vault: Address;
  blockNumber: bigint;
  logIndex: number;
  txHash: string;
  kind: "swapped" | "sold" | "allowed";
  /** swapped: {caller, tokenOut, amountIn, amountOut, byOwner}; sold: {caller, tokenIn, amountIn, ethOut, byOwner}; allowed: {token, allowed}. */
  args: Record<string, string | boolean>;
}

/** Where scanned events live between reads. `createDbVaultEventStore` in @alter/db is the Postgres one. */
export interface VaultEventStore {
  /** The last block already scanned for the vault, or null when it was never scanned. */
  lastBlock(vault: Address): Promise<bigint | null>;
  /**
   * Save new events and the new last scanned block together (atomically). An event already stored at the same
   * (vault, block, logIndex) is replaced. `fromBlock`, when given, is where this scan started: stored events of
   * the vault from there to `lastBlock` that are not in `events` were reorged away and are removed.
   */
  save(vault: Address, events: VaultEvent[], lastBlock: bigint, fromBlock?: bigint): Promise<void>;
  /** Every stored event of the vault, oldest first. */
  load(vault: Address): Promise<VaultEvent[]>;
}

export interface SyncOptions extends ChunkOptions {
  store: VaultEventStore;
  /** The vault's deploy block: nothing before it is ever read. Default: found by binary search (cached). */
  fromBlock?: bigint;
  toBlock?: bigint;
  client?: ChainClient;
}

/**
 * Bring the store up to date: read only the blocks after what it has (starting SCAN_OVERLAP_BLOCKS early, never before
 * the deploy block) up to the head, save the events with the new last block, and return everything stored, oldest first.
 */
export async function syncVaultEvents(vault: Address, o: SyncOptions): Promise<VaultEvent[]> {
  const client = o.client ?? publicClient();
  const key = vault.toLowerCase() as Address;
  const deployBlock = o.fromBlock ?? (await findDeployBlock(key, client));
  const head = o.toBlock ?? (await client.getBlockNumber());
  const last = await o.store.lastBlock(key);
  let start = last === null ? deployBlock : last + 1n - SCAN_OVERLAP_BLOCKS;
  if (start < deployBlock) start = deployBlock;
  if (start > head) return o.store.load(key);
  // Scan in slices and save after each, so a long first scan (a vault many thousands of blocks old, 200 blocks a request)
  // keeps its progress when the caller gives up or the provider hiccups; the next read resumes where this stopped.
  const SLICE = 10_000n;
  for (let from = start; from <= head; from += SLICE) {
    const to = from + SLICE - 1n > head ? head : from + SLICE - 1n;
    const logs = await getLogsChunked(
      (fromBlock, toBlock) => client.getLogs({ address: key, events: [swappedEvent, soldEvent, tokenAllowedSetEvent], fromBlock, toBlock }),
      from,
      to,
      o,
    );
    const events: VaultEvent[] = [];
    for (const l of logs) {
      const base = { vault: key, blockNumber: l.blockNumber, logIndex: l.logIndex, txHash: l.transactionHash };
      const a = l.args as Record<string, unknown>;
      if (l.eventName === "Swapped") {
        events.push({ ...base, kind: "swapped", args: { caller: a.caller as string, tokenOut: a.tokenOut as string, amountIn: String(a.amountIn), amountOut: String(a.amountOut), byOwner: Boolean(a.byOwner) } });
      } else if (l.eventName === "Sold") {
        events.push({ ...base, kind: "sold", args: { caller: a.caller as string, tokenIn: a.tokenIn as string, amountIn: String(a.amountIn), ethOut: String(a.ethOut), byOwner: Boolean(a.byOwner) } });
      } else if (l.eventName === "TokenAllowedSet") {
        events.push({ ...base, kind: "allowed", args: { token: a.token as string, allowed: Boolean(a.allowed) } });
      }
    }
    await o.store.save(key, events, to, from);
  }
  return o.store.load(key);
}
