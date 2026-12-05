"use client";

import { canonicalTokenId, LISTED_TOKENS, listedToken, priceImpactPct } from "@alter/core";
import { useState } from "react";
import { cx } from "@/lib/cx";
import type { TokenPool } from "@/lib/token-pool";
import { hbarBig } from "@/lib/vault-calls";
import { ChoiceGroup, type Choice } from "./side-switch";

const OTHER = "other";
const CHOICES: Choice<string>[] = [
  ...LISTED_TOKENS.map((t) => ({ id: t.tokenId, label: t.symbol, ariaLabel: `${t.symbol}, ${t.name}, ${t.tokenId}` })),
  { id: OTHER, label: "Other" },
];

/** One line under the picker on the token's pool: its size, a warning when it is small, or why it can't be traded. */
export function poolLine(pool: TokenPool, buyHbar: number | null): { text: string; tone: "sub" | "warn" | "refuse" } | null {
  switch (pool.state) {
    case "idle":
      return null;
    case "loading":
      return { text: "Reading its SaucerSwap pool…", tone: "sub" };
    case "error":
      return { text: pool.message, tone: "sub" };
    case "none":
      return { text: pool.message, tone: "refuse" };
    case "ready": {
      const name = listedToken(pool.tokenId)?.name ?? pool.symbol;
      const size = `${hbarBig(pool.poolHbar)} HBAR`;
      if (pool.health === "ok") return { text: `${name} · ${size} in its SaucerSwap pool`, tone: "sub" };
      const impact = buyHbar !== null ? priceImpactPct(buyHbar, pool.poolHbar) : null;
      const move =
        impact !== null
          ? `A ${hbarBig(buyHbar!)} HBAR buy fills about ${impact < 0.1 ? "0.1" : impact.toFixed(1)}% under the current price`
          : "Each sale moves its price noticeably";
      return { text: `Small pool: ${size}. ${move}, so your slippage limit may refuse some trades.`, tone: "warn" };
    }
  }
}

/**
 * The token a made card trades: the listed tokens as pills, or any token ID under Other. Below it, the token's
 * SaucerSwap pool as `poolLine` words it.
 */
export function TokenPicker({
  value,
  onChange,
  pool,
  buyHbar,
  className,
}: {
  value: string;
  onChange: (tokenId: string) => void;
  pool: TokenPool;
  /** The HBAR a buy spends, for the small-pool estimate; null for a sell. */
  buyHbar: number | null;
  className?: string;
}) {
  const listed = listedToken(canonicalTokenId(value.trim()));
  // Other stays open while its field is edited, even when the typed ID happens to be a listed one.
  const [other, setOther] = useState(!listed);
  const picked = other ? OTHER : (listed?.tokenId ?? OTHER);
  const line = poolLine(pool, buyHbar);

  return (
    <div className={className}>
      <ChoiceGroup
        label="Token"
        choices={CHOICES}
        value={picked}
        onChange={(id) => {
          if (id === OTHER) {
            setOther(true);
            if (listed) onChange("");
          } else {
            setOther(false);
            onChange(id);
          }
        }}
      />
      {picked === OTHER ? (
        <label className="mt-2 flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
          <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">Token ID</span>
          <input
            name="token"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0.0.1183558"
            className="w-0 min-w-0 flex-1 bg-transparent text-right text-[17px] font-medium text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-grey"
          />
          {pool.state === "ready" && pool.symbol !== pool.tokenId ? <span className="flex-none text-[15px] text-grey">{pool.symbol}</span> : null}
        </label>
      ) : null}
      <p aria-live="polite" className={cx("min-h-[18px] px-1 pt-2 text-[13px] leading-[18px]", line?.tone === "refuse" ? "text-refuse" : line?.tone === "warn" ? "text-ink" : "text-sub")} data-testid="token-pool">
        {line?.text ?? ""}
      </p>
    </div>
  );
}
