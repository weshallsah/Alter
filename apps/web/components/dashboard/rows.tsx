"use client";

import { ArrowUpRight, Coin } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { shownVerdict } from "@/components/activity/types";
import { Avatar } from "@/components/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/money";
import type { DecisionRow } from "@/lib/types";
import { hbarText } from "@/lib/vault-calls";

const LOGOS: Record<string, string> = { SAUCE: "/tokens/sauce.png", WBTC: "/tokens/wbtc.png", HBAR: "/tokens/hbar.png" };

/** A token's real logo in a circle; unknown tokens get a black circle with a coin. `by` badges who acted. */
export function TokenMark({ symbol, size = 40, agent, by }: { symbol: string; size?: number; agent?: boolean; by?: ReactNode }) {
  const src = LOGOS[symbol.toUpperCase()];
  const badge = by ?? (agent ? <Avatar agent size={16} /> : null);
  return (
    <span className="relative flex-none" style={{ width: size, height: size }}>
      {src ? (
        <img src={src} alt="" width={size} height={size} className="size-full rounded-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-full bg-[#0a0a0a] text-white">
          <Coin size={Math.round(size * 0.5)} />
        </span>
      )}
      {badge ? <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-tile">{badge}</span> : null}
    </span>
  );
}

export function tradeTitle(d: DecisionRow): string {
  const sym = d.intent.tokenOutSymbol ?? d.intent.tokenOut;
  const did = `${d.intent.side === "sell" ? "Sold" : "Bought"} ${sym}`;
  if (d.event === "approved") return did;
  if (d.event === "rejected") return "You declined";
  const v = shownVerdict(d).verdict;
  return v === "allow" ? did : v === "ask" ? "Asked you" : v === "pending" ? "Confirming" : "Refused";
}

/** True when the trade went through: HBAR left the vault for a buy, or came in for a sale. */
export const tradeDone = (d: DecisionRow) => d.event === "approved" || (d.event === "evaluated" && shownVerdict(d).verdict === "allow");

/** The row's dollar figure: minus for HBAR spent on a buy, plus for HBAR a sale brought in, bare when nothing moved. */
export const tradeUsd = (d: DecisionRow, rate: number | null) =>
  rate === null ? "$–" : `${tradeDone(d) ? (d.intent.side === "sell" ? "+" : "-") : ""}${formatUsd(d.intent.amountIn * rate)}`;

export const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(",", " ·");

/**
 * One "Recent trades" row: token mark with who acted, a title, a grey sub line, the amount right-aligned.
 * With `href` the whole row opens HashScan.
 */
export function TradeRow({
  symbol,
  title,
  sub,
  usd,
  hbar,
  strong = true,
  href,
  agent,
  by,
  arrow,
  children,
}: {
  symbol: string;
  title: ReactNode;
  sub: ReactNode;
  usd: string;
  hbar?: string;
  strong?: boolean;
  href?: string | null;
  agent?: boolean;
  by?: ReactNode;
  /** Shows that the row opens HashScan. */
  arrow?: boolean;
  /** Extra lines under the row (Advanced detail). */
  children?: ReactNode;
}) {
  const inner = (
    <>
      <TokenMark symbol={symbol} agent={agent} by={by} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[16px] leading-5 font-medium text-ink">{title}</p>
        <p className="truncate text-[13px] leading-[18px] text-sub">{sub}</p>
      </div>
      <div className="flex-none text-right">
        <p className={cx("text-[16px] leading-5 font-medium tabular-nums", strong ? "text-ink" : "text-sub")}>{usd}</p>
        {hbar ? <p className="text-[13px] leading-[18px] text-sub tabular-nums">{hbar}</p> : null}
      </div>
      {href && arrow ? <ArrowUpRight size={16} weight="bold" aria-hidden="true" className="flex-none text-sub" /> : null}
    </>
  );
  return (
    <div>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="-m-1 flex items-center gap-3 rounded-[16px] p-1 transition-colors hover:bg-tile-hi">
          {inner}
        </a>
      ) : (
        <div className="flex items-center gap-3">{inner}</div>
      )}
      {children}
    </div>
  );
}

/** A decision as a trade row: what Alter (or you) did, when, and how much. */
export function DecisionTradeRow({ d, rate, sub, link = true, children }: { d: DecisionRow; rate: number | null; sub?: ReactNode; link?: boolean; children?: ReactNode }) {
  const done = tradeDone(d);
  return (
    <TradeRow
      symbol={d.intent.tokenOutSymbol ?? ""}
      title={tradeTitle(d)}
      sub={sub ?? when(d.createdAt)}
      usd={tradeUsd(d, rate)}
      hbar={`${hbarText(d.intent.amountIn)} HBAR`}
      strong={done}
      href={link ? (d.txUrl ?? d.hcsMessageUrl ?? d.hcsUrl) : null}
      agent
    >
      {children}
    </TradeRow>
  );
}

export function RowSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton width={40} height={40} radius="50%" />
      <div className="flex flex-1 flex-col gap-1.5">
        <Skeleton width="50%" height={12} radius={4} />
        <Skeleton width="30%" height={10} radius={4} />
      </div>
      <Skeleton width={56} height={12} radius={4} />
    </div>
  );
}
