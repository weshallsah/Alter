"use client";

import { useEffect, useState } from "react";
import { api } from "./client";
import type { Status } from "./types";

export type TokenPrice = { priceHbar: number; source: "status" | "pool" | "swap" } | { priceHbar: null; source: null };

const REFRESH_MS = 60_000;

async function poolPrice(id: string): Promise<number | null> {
  try {
    const res = await fetch(`/tokens/price?token=${encodeURIComponent(id)}`, { cache: "no-store" });
    const body = (await res.json()) as { priceHbar?: number };
    return res.ok && typeof body.priceHbar === "number" && body.priceHbar > 0 ? body.priceHbar : null;
  } catch {
    return null;
  }
}

/** The last swap price of the past week, from the pool's Sync logs on the mirror. */
async function lastSwapPrice(id: string): Promise<number | null> {
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86_400_000 + 60_000);
  const q = new URLSearchParams({ token: id, network: "testnet", from: from.toISOString(), to: to.toISOString() });
  try {
    const res = await fetch(`/habits/prices?${q}`, { cache: "no-store" });
    const body = (await res.json()) as { points?: { price: number }[] };
    const last = body.points?.[body.points.length - 1];
    return res.ok && last && last.price > 0 ? last.price : null;
  } catch {
    return null;
  }
}

/**
 * HBAR per whole token for the vault's tokens: the api's /status price, else the SaucerSwap testnet pool's spot price,
 * else the pool's last swap. A token none of them can price stays null; it is never guessed.
 * Undefined means still loading.
 */
export function useTokenPrices(tokenIds: string[]): Record<string, TokenPrice | undefined> {
  const key = [...new Set(tokenIds)].sort().join(",");
  const [prices, setPrices] = useState<Record<string, TokenPrice>>({});
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const ids = key.split(",");
    const load = async () => {
      const found: Record<string, TokenPrice> = {};
      try {
        const status = await api<Status>("/status");
        for (const t of status.wallet?.tokens ?? []) if (t.priceHbar !== null && t.priceHbar > 0) found[t.tokenId] = { priceHbar: t.priceHbar, source: "status" };
      } catch {}
      await Promise.all(
        ids
          .filter((id) => !(id in found))
          .map(async (id) => {
            const pool = await poolPrice(id);
            if (pool !== null) return void (found[id] = { priceHbar: pool, source: "pool" });
            const swap = await lastSwapPrice(id);
            found[id] = swap !== null ? { priceHbar: swap, source: "swap" } : { priceHbar: null, source: null };
          }),
      );
      if (alive) setPrices(found);
    };
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key]);
  return prices;
}
