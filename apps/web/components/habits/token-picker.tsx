"use client";

import { priceImpactPct } from "@alter/core";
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
}: {
  value: string;
  onChange: (tokenId: string) => void;
  pool: TokenPool;
  /** The ETH a buy spends, for the small-pool estimate; null for a sell. */
  buyEth: number | null;
  className?: string;
}) {
  const line = poolLine(pool, buyEth);

  return (
    <div className={className}>
      <label className="flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
        <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">Token address</span>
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
      </label>
      <p aria-live="polite" className={cx("min-h-[18px] px-1 pt-2 text-[13px] leading-[18px]", line?.tone === "refuse" ? "text-refuse" : line?.tone === "warn" ? "text-ink" : "text-sub")} data-testid="token-pool">
        {line?.text ?? ""}
      </p>
      {pool.state === "ready" ? <ReferencePrice symbol={pool.symbol} className="px-1" /> : null}
      <Disclaimers only={[1, 2, 3]} className="px-1 pt-1 text-[12px] leading-[16px] text-sub" />
    </div>
  );
}
