// STUB (stage 3 gate). docs/exits/contract.md §3.2: the one-time TokenWithdrawn backfill. Stage 5 replaces the body.
import type { Address } from "@alter/chain";
import type { Db } from "@alter/db";

/** One TokenWithdrawn log as viem returns it (args decoded). */
export interface WithdrawnLog {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  args: { token: string; to: string; amount: bigint };
}

/** Reads TokenWithdrawn logs of one vault over [fromBlock, toBlock]; the default goes through getLogsChunked. */
export type WithdrawnLogReader = (vault: Address, fromBlock: bigint, toBlock: bigint) => Promise<WithdrawnLog[]>;

/**
 * Reads only TokenWithdrawn over [deployBlock, vault_scans.last_block], saves them as kind "withdrawn" with no
 * fromBlock (nothing deleted), then sets vault_scans.withdrawn_scanned = true. Runs once per vault.
 */
export async function backfillWithdrawals(
  _deps: { db: Db; readWithdrawn: WithdrawnLogReader },
  _vault: { address: Address; deployBlock: bigint | null },
): Promise<void> {
  throw new Error("not implemented: backfillWithdrawals");
}
