// STUB (stage 3 gate). docs/exits/contract.md §4.1 "The real syncMoves": pool price moves WITH the hash of the swap
// that made each one, for typicalMovePct. Its own cache: packages/chain's syncLogsCached keeps no hashes. Stage 6
// replaces every body below.
import type { MovePoint } from "@alter/core";

/** One Sync log of the token's pair, with the hash of its transaction. Reserves in raw units. */
export interface SyncMoveLog {
  blockNumber: bigint;
  logIndex: number;
  /** As the node gives it; null only when the node gives none. */
  transactionHash: string | null;
  reserveEth: bigint;
  reserveToken: bigint;
}

/** What readSyncMoves reads. Every field has a chain default (§4.1); tests replace them. */
export interface SyncMovesIo {
  /** The token's WETH pair (lower case) and decimals. Default: getToken + findPair. */
  pairOf(token: string): Promise<{ pair: string; decimals: number }>;
  /** [from, to] as blocks. Default: startBlockCached(from) + 1n, and blockAtOrBefore(to) clamped to getBlockNumber(). */
  blocks(range: { from: Date; to: Date }): Promise<{ from: bigint; to: bigint }>;
  /** Sync logs of `pair` over [from, to], hash kept. Default: getLogsChunked over client.getLogs({ event: syncEvent }). */
  logs(pair: string, from: bigint, to: bigint): Promise<SyncMoveLog[]>;
  /** Unix seconds per block. Default: blockTimestamps. */
  times(blocks: bigint[]): Promise<Map<bigint, number>>;
}

/** Most pairs whose logs are kept. */
export const SYNC_MOVES_CACHE_PAIRS = 50;

/**
 * Every Sync log of the token's pair over the range, oldest first by (block, logIndex), one MovePoint each:
 * `at` = the block's time, `price` = spotPrice(reserveEth, reserveToken, decimals), `txHash` = transactionHash in
 * lower case. Logs with a 0 reserve are left out. Logs are cached per pair as one block interval (BoundedCache of
 * SYNC_MOVES_CACHE_PAIRS); a later read asks only for blocks after the cached ones.
 */
export async function readSyncMoves(_token: string, _range: { from: Date; to: Date }, _io?: Partial<SyncMovesIo>): Promise<MovePoint[]> {
  throw new Error("not implemented: readSyncMoves");
}

/** ExitSources.syncMoves by default: readSyncMoves over the last PRICE_MAX_RANGE_DAYS (3) days up to now. */
export function defaultSyncMoves(_io?: Partial<SyncMovesIo>): (token: string, ownTxHashes: ReadonlySet<string>) => Promise<MovePoint[]> {
  throw new Error("not implemented: defaultSyncMoves");
}

/** Forget cached logs (tests). */
export function clearSyncMovesCache(): void {
  throw new Error("not implemented: clearSyncMovesCache");
}
