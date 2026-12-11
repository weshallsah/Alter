import { and, asc, eq, gte, lte, notInArray, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { pricePoints, vaultEvents, vaultScans } from "./schema.js";

/** One vault event as stored. `args` holds bigints as decimal strings. Structurally the same as @alter/chain's VaultEvent. */
export interface StoredVaultEvent {
  vault: string;
  blockNumber: bigint;
  logIndex: number;
  txHash: string;
  kind: "swapped" | "sold" | "allowed";
  args: Record<string, string | boolean>;
}

/** The Postgres-backed store @alter/chain's getVaultAllowlist, getVaultTrades, readWallet and getHistory take as `store`. */
export interface DbVaultEventStore {
  lastBlock(vault: string): Promise<bigint | null>;
  /**
   * Save `events` and the new `lastBlock` in one transaction. Re-saving a (vault, block, logIndex) already stored
   * replaces it (identical content is a no-op). With `fromBlock`, stored events of the vault in [fromBlock, lastBlock]
   * that are not in `events` are deleted: a block that was re-scanned and lost an event to a reorg.
   */
  save(vault: string, events: StoredVaultEvent[], lastBlock: bigint, fromBlock?: bigint): Promise<void>;
  load(vault: string): Promise<StoredVaultEvent[]>;
}

export function createDbVaultEventStore(db: Db): DbVaultEventStore {
  return {
    async lastBlock(vault) {
      const [row] = await db.select({ lastBlock: vaultScans.lastBlock }).from(vaultScans).where(eq(vaultScans.vault, vault.toLowerCase()));
      return row?.lastBlock ?? null;
    },

    async save(vaultAddress, events, lastBlock, fromBlock) {
      const vault = vaultAddress.toLowerCase();
      await db.transaction(async (tx) => {
        if (fromBlock !== undefined) {
          const keep = events.map((e) => e.blockNumber * 1_000_000n + BigInt(e.logIndex));
          const inRange = and(eq(vaultEvents.vault, vault), gte(vaultEvents.blockNumber, fromBlock), lte(vaultEvents.blockNumber, lastBlock));
          if (keep.length === 0) await tx.delete(vaultEvents).where(inRange);
          else {
            await tx
              .delete(vaultEvents)
              .where(and(inRange, notInArray(sql<string>`(${vaultEvents.blockNumber} * 1000000 + ${vaultEvents.logIndex})`, keep.map(String))));
          }
        }
        for (let i = 0; i < events.length; i += 500) {
          await tx
            .insert(vaultEvents)
            .values(events.slice(i, i + 500).map((e) => ({ vault, blockNumber: e.blockNumber, logIndex: e.logIndex, txHash: e.txHash, kind: e.kind, args: e.args })))
            .onConflictDoUpdate({
              target: [vaultEvents.vault, vaultEvents.blockNumber, vaultEvents.logIndex],
              set: { txHash: sql`excluded.tx_hash`, kind: sql`excluded.kind`, args: sql`excluded.args` },
            });
        }
        await tx
          .insert(vaultScans)
          .values({ vault, lastBlock })
          .onConflictDoUpdate({ target: vaultScans.vault, set: { lastBlock, updatedAt: sql`now()` } });
      });
    },

    async load(vault) {
      const rows = await db
        .select()
        .from(vaultEvents)
        .where(eq(vaultEvents.vault, vault.toLowerCase()))
        .orderBy(asc(vaultEvents.blockNumber), asc(vaultEvents.logIndex));
      return rows.map((r) => ({ vault: r.vault, blockNumber: r.blockNumber, logIndex: r.logIndex, txHash: r.txHash, kind: r.kind, args: r.args }));
    },
  };
}

/**
 * Recorded pool prices of a token (one row per worker tick), oldest first. `t` is the time the worker recorded the
 * price, as an ISO string. This is what card triggers should read: no logs, no RPC.
 */
export async function readRecordedPrices(
  db: Db,
  tokenId: string,
  range: { from?: Date; to?: Date } = {},
): Promise<{ t: string; price: number }[]> {
  const rows = await db
    .select({ at: pricePoints.at, price: pricePoints.price })
    .from(pricePoints)
    .where(
      and(
        eq(pricePoints.tokenId, tokenId.toLowerCase()),
        range.from ? gte(pricePoints.at, range.from) : undefined,
        range.to ? lte(pricePoints.at, range.to) : undefined,
      ),
    )
    .orderBy(asc(pricePoints.at));
  return rows.map((r) => ({ t: r.at.toISOString(), price: r.price }));
}
