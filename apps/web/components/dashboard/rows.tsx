"use client";

import { ArrowUpRight } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { shownVerdict } from "@/components/activity/types";
import { Avatar } from "@/components/avatar";
import { TokenIcon } from "@/components/token-icon";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/cx";
import { formatUsd } from "@/lib/money";
import type { DecisionRow } from "@/lib/types";
import { ethText } from "@/lib/vault-calls";

/** A token's real logo in a circle (by ID or symbol); unknown tokens get a black circle with a coin. `by` badges who acted. */
export function TokenMark({ symbol, tokenId, size = 40, agent, by }: { symbol: string; tokenId?: string | null; size?: number; agent?: boolean; by?: ReactNode }) {
  const badge = by ?? (agent ? <Avatar agent size={16} /> : null);
  return (
    <span className="relative flex-none" style={{ width: size, height: size }}>
      <TokenIcon symbol={symbol} tokenId={tokenId} size={size} />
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

/** True when the trade went through: ETH left the vault for a buy, or came in for a sale. */
export const tradeDone = (d: DecisionRow) => d.event === "approved" || (d.event === "evaluated" && shownVerdict(d).verdict === "allow");

/** The row's dollar figure: minus for ETH spent on a buy, plus for ETH a sale brought in, bare when nothing moved. */
export const tradeUsd = (d: DecisionRow, rate: number | null) =>
  rate === null ? "" : `${tradeDone(d) ? (d.intent.side === "sell" ? "+" : "-") : ""}${formatUsd(d.intent.amountIn * rate)}`;

export const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(",", " ·");

/**
 * One "Recent trades" row: token mark with who acted, a title, a grey sub line, the amount right-aligned.
 * With `href` the whole row opens Basescan.
 */
export function TradeRow({
  symbol,
  tokenId,
  title,
  sub,
  usd,
  eth,
  strong = true,
  href,
  agent,
  by,
  arrow,
  children,
}: {
  symbol: string;
  tokenId?: string | null;
  title: ReactNode;
  sub: ReactNode;
  usd: string;
  eth?: string;
  strong?: boolean;
  href?: string | null;
  agent?: boolean;
  by?: ReactNode;
  /** Shows that the row opens Basescan. */
  arrow?: boolean;
  /** Extra lines under the row (Advanced detail). */
  children?: ReactNode;
}) {
  const inner = (
    <>
      <TokenMark symbol={symbol} tokenId={tokenId} agent={agent} by={by} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[16px] leading-5 font-medium text-ink">{title}</p>
        <p className="truncate text-[13px] leading-[18px] text-sub">{sub}</p>
      </div>
      <div className="flex-none text-right">
        {usd ? <p className={cx("text-[16px] leading-5 font-medium tabular-nums", strong ? "text-ink" : "text-sub")}>{usd}</p> : null}
        {eth ? <p className={usd ? "text-[13px] leading-[18px] text-sub tabular-nums" : cx("text-[16px] leading-5 font-medium tabular-nums", strong ? "text-ink" : "text-sub")}>{eth}</p> : null}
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
      tokenId={d.intent.tokenOut}
      title={tradeTitle(d)}
      sub={sub ?? when(d.createdAt)}
      usd={tradeUsd(d, rate)}
      eth={`${ethText(d.intent.amountIn)} ETH`}
      strong={done}
      href={link ? d.txUrl : null}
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
