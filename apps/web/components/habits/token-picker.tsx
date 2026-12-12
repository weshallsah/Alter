"use client";

import { priceImpactPct } from "@alter/core";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Disclaimers, TestStockTag } from "@/components/disclaimers";
import { ReferencePrice } from "@/components/reference-price";
import { cx } from "@/lib/cx";
import type { TokenPool } from "@/lib/token-pool";
import { ethBig } from "@/lib/vault-calls";

/** One line under the picker on the token's pool: its size, a warning when it is small, or why it can't be traded. */
export function poolLine(pool: TokenPool, buyEth: number | null): { text: string; tone: "sub" | "warn" | "refuse" } | null {
  switch (pool.state) {
    case "idle":
      return null;
    case "loading":
      return { text: "Reading its Uniswap pool…", tone: "sub" };
    case "error":
      return { text: pool.message, tone: "sub" };
    case "none":
      return { text: pool.message, tone: "refuse" };
    case "ready": {
      const name = pool.symbol;
      const size = `${ethBig(pool.poolEth)} ETH`;
      if (pool.health === "ok") return { text: `${name} · ${size} in its Uniswap pool`, tone: "sub" };
      const impact = buyEth !== null ? priceImpactPct(buyEth, pool.poolEth) : null;
      const move =
        impact !== null
          ? `A ${ethBig(buyEth!)} ETH buy fills about ${impact < 0.1 ? "0.1" : impact.toFixed(1)}% under the current price`
          : "Each sale moves its price noticeably";
      return { text: `Small pool: ${size}. ${move}, so your slippage limit may refuse some trades.`, tone: "warn" };
    }
  }
}

export interface DemoToken {
  symbol: string;
  name: string;
  address: string;
}

let demoCache: Promise<DemoToken[]> | undefined;
/** GET /demo-tokens: the test tokens Alter deployed, so nobody has to look up an address. Empty until they exist. */
export function loadDemoTokens(): Promise<DemoToken[]> {
  demoCache ??= api<{ tokens: DemoToken[] }>("/demo-tokens").then((b) => b.tokens, () => []);
  return demoCache;
}
export const resetDemoTokens = () => (demoCache = undefined);

/**
 * The token a made card trades: any token, by its address. Below it, the token's
 * Uniswap pool as `poolLine` words it.
 */
export function TokenPicker({
  value,
  onChange,
  pool,
  buyEth,
  className,
  selected,
  onSelectedChange,
}: {
  value: string;
  onChange: (tokenId: string) => void;
  pool: TokenPool;
  /** The ETH a buy spends, for the small-pool estimate; null for a sell. */
  buyEth: number | null;
  className?: string;
  /** With these two, the test tokens are checkboxes: one habit can cover several of them. `value` is the first one. */
  selected?: string[];
  onSelectedChange?: (addresses: string[]) => void;
}) {
  const multi = !!selected && !!onSelectedChange;
  const line = poolLine(pool, buyEth);
  const [tokens, setTokens] = useState<DemoToken[]>([]);
  const [other, setOther] = useState(false);
  useEffect(() => {
    let live = true;
    loadDemoTokens().then((t) => live && setTokens(t));
    return () => {
      live = false;
    };
  }, []);
  const chosen = tokens.find((t) => t.address === value.trim().toLowerCase());
  const showAddress = tokens.length === 0;
  const pick = (address: string) => {
    if (multi) {
      const next = selected!.includes(address) ? selected!.filter((a) => a !== address) : [...selected!, address];
      onSelectedChange!(next);
      onChange(next[0] ?? "");
    } else onChange(address);
  };

  return (
    <div className={className}>
      {tokens.length > 0 ? (
        <div role={multi ? "group" : "radiogroup"} aria-label={multi ? "Stocks (pick one or more)" : "Stock"} className="flex flex-wrap gap-2">
          {tokens.map((t) => (
            <button
              key={t.address}
              type="button"
              role={multi ? "checkbox" : "radio"}
              aria-checked={multi ? selected!.includes(t.address) : chosen?.address === t.address}
              data-testid={`token-${t.symbol}`}
              onClick={() => pick(t.address)}
              className={cx(
                "h-[44px] rounded-full px-4 text-[15px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                (multi ? selected!.includes(t.address) : chosen?.address === t.address) ? "bg-ink text-white" : "bg-field text-ink",
              )}
            >
              {t.symbol}
            </button>
          ))}
          <button type="button" onClick={() => setOther((o) => !o)} className="h-[44px] rounded-full px-3 text-[13px] text-sub underline">
            {other ? "Hide search" : "Search stocks"}
          </button>
        </div>
      ) : null}
      {other ? <StockSearch isPicked={(a) => (multi ? selected!.includes(a) : chosen?.address === a)} onPick={pick} /> : null}
      {chosen ? <p className="px-1 pt-2 text-[13px] leading-[18px] text-sub">{chosen.name}</p> : null}
      {showAddress ? <label className="flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
        <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">Stock address</span>
          <input
            name="token"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="0x…"
            className="w-0 min-w-0 flex-1 bg-transparent text-right text-[17px] font-medium text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-grey"
          />
          {pool.state === "ready" && pool.symbol !== pool.tokenId ? <span className="flex-none text-[15px] text-grey">{pool.symbol}<TestStockTag symbol={pool.symbol} className="text-[12px]" /></span> : null}
      </label> : null}
      <p aria-live="polite" className={cx("min-h-[18px] px-1 pt-2 text-[13px] leading-[18px]", line?.tone === "refuse" ? "text-refuse" : line?.tone === "warn" ? "text-ink" : "text-sub")} data-testid="token-pool">
        {line?.text ?? ""}
      </p>
      {pool.state === "ready" ? <ReferencePrice symbol={pool.symbol} className="px-1" /> : null}
      <Disclaimers only={[1, 2, 3]} className="px-1 pt-1 text-[12px] leading-[16px] text-sub" />
    </div>
  );
}

interface StockHit {
  ticker: string;
  name: string;
  testnetAddress?: string;
  testnetSymbol?: string;
}

/** Search stocks by name (Coinbase's tokenized-stock list, through the API). Only stocks with a Base Sepolia test version can be picked. */
function StockSearch({ onPick, isPicked }: { onPick: (address: string) => void; isPicked: (address: string) => boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<StockHit[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<{ stocks: StockHit[] }>(`/stocks?q=${encodeURIComponent(q)}`).then((b) => live && setHits(b.stocks), () => live && setHits([]));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return (
    <div className="pt-2">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label="Search stocks by name"
        placeholder="Search a stock by name, like Apple"
        autoComplete="off"
        className="h-[48px] w-full rounded-[16px] bg-field px-4 text-[16px] text-ink outline-none placeholder:text-grey focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      />
      <ul className="flex max-h-[240px] flex-col gap-1 overflow-y-auto pt-2" data-testid="stock-results">
        {hits.map((h) => (
          <li key={h.ticker}>
            <button
              type="button"
              disabled={!h.testnetAddress}
              onClick={() => h.testnetAddress && onPick(h.testnetAddress)}
              className={cx("flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[15px]", h.testnetAddress ? "text-ink hover:bg-field" : "cursor-not-allowed text-grey")}
            >
              <span>{h.name} <span className="text-sub">{h.ticker}</span></span>
              <span className="text-[12px] text-sub">{h.testnetAddress ? (isPicked(h.testnetAddress) ? "Picked" : "Practice stock") : "Not on the test list yet"}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
