import { readRecordedPrices, type Db } from "@alter/db";
import type { PricePoint } from "@alter/core";
import type { HistoryResult } from "./deps.js";

/**
 * Pool prices come from what the worker recorded each tick (price_points), not from logs: for every token in
 * the history that has at least two recorded points in its period they replace the log-read series. A token with
 * fewer recorded points keeps the series chain read from the pool's Sync logs as a fallback.
 */
export async function withRecordedPrices(db: Db, h: HistoryResult): Promise<HistoryResult> {
  const range = { from: new Date(h.from), to: new Date(h.to) };
  const pricesByToken: Record<string, PricePoint[]> = { ...h.pricesByToken };
  for (const tokenId of Object.keys(pricesByToken)) {
    const recorded = await readRecordedPrices(db, tokenId, range);
    if (recorded.length >= 2) pricesByToken[tokenId] = recorded.map((p) => ({ at: p.t, price: p.price }));
  }
  return { ...h, pricesByToken };
}
