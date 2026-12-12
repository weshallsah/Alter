"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/money";

export const REFERENCE_LABEL = "Real stock reference (Chainlink, Base mainnet). Display only.";

/** GET /reference-prices (apps/api/src/routes/reference-prices.ts). */
export interface ReferencePriceRow {
  symbol: string;
  price: number | null;
  updatedAt: string | null;
  state: "open" | "closed" | "stale" | "unavailable";
  text: string;
}

const CACHE_MS = 60_000;
let cache: { at: number; rows: Promise<ReferencePriceRow[]> } | undefined;
/** One shared request per minute, however many rows ask. */
export function loadReferencePrices(): Promise<ReferencePriceRow[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const rows = api<{ prices: ReferencePriceRow[] }>("/reference-prices").then((b) => b.prices);
    cache = { at: Date.now(), rows };
    rows.catch(() => (cache = undefined));
  }
  return cache.rows;
}
/** Forget the shared answer (tests). */
export const resetReferencePrices = () => (cache = undefined);

/** "tAAPL" -> "AAPL" for the three test tokens; anything else has no real stock behind it. */
export const realSymbolOf = (testSymbol: string | null | undefined) => (testSymbol && /^t(AAPL|NVDA|TSLA)$/.test(testSymbol) ? testSymbol.slice(1) : null);

/** The real stock's reference price beside a test token. Display only: never used for a trade. Renders nothing for other tokens. */
export function ReferencePrice({ symbol, className }: { symbol?: string | null; className?: string }) {
  const real = realSymbolOf(symbol);
  const [row, setRow] = useState<ReferencePriceRow | null | undefined>(undefined);
  useEffect(() => {
    if (!real) return;
    let alive = true;
    loadReferencePrices().then(
      (rows) => alive && setRow(rows.find((r) => r.symbol === real) ?? null),
      () => alive && setRow(null),
    );
    return () => {
      alive = false;
    };
  }, [real]);
  if (!real || row === undefined) return null;
  const shown = row !== null && row.price !== null;
  return (
    <p className={cx("text-[12px] leading-4 text-sub", className)} title={REFERENCE_LABEL} data-testid="reference-price">
      {shown ? (
        <>
          {real} {formatUsd(row.price!)} · {row.text}
        </>
      ) : (
        <>Reference price unavailable</>
      )}{" "}
      <span className="opacity-80">{REFERENCE_LABEL}</span>
    </p>
  );
}
