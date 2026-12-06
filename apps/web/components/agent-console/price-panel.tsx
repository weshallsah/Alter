"use client";

import { useId, useMemo, useState } from "react";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import type { AgentEvent } from "@/lib/agent-events";
import type { CardRow } from "@/lib/types";
import { clock, priceSeries, RANGE_MS, ruleFromEvals, triggerLine, type PriceSeries, type Range, type TriggerLine } from "./model";
import { minutes, num, pct } from "./sentence";
import { Empty, TokenLogo } from "./ui";

/** Each watched token's price from the agent's reads, with the price its card fires at as a dashed line. */
export function PricePanel({
  index,
  className,
  events,
  cards,
  symbols,
  range,
  loading,
}: {
  index: number;
  className?: string;
  events: AgentEvent[];
  cards: CardRow[] | null;
  symbols: Record<string, string>;
  range: Range;
  loading: boolean;
}) {
  // Keyed to the minute, so the range window does not recompute on every render.
  const minute = Math.floor(Date.now() / 60_000);
  const series = useMemo(() => priceSeries(events, minute * 60_000 - RANGE_MS[range], symbols), [events, minute, range, symbols]);
  return (
    <Tile index={index} label="Prices" className={className}>
      <TileHead title="Prices" />
      <p className="mt-1 text-[13px] leading-[18px] text-sub">What the agent read each tick. The dashed line is where your card fires.</p>
      {loading ? (
        <Loading label="Loading prices" className="mt-6 flex flex-col gap-6">
          {[0, 1].map((i) => (
            <div key={i}>
              <div className="flex items-center gap-3">
                <Skeleton width={32} height={32} radius="50%" />
                <Skeleton width={90} height={14} radius={5} />
              </div>
              <Skeleton className="mt-4" height={96} radius={12} />
            </div>
          ))}
        </Loading>
      ) : series.length === 0 ? (
        <Empty className="mt-6">No prices read yet. The agent reads the price of each token you have a card on every 5 s.</Empty>
      ) : (
        <ul className="mt-6 flex flex-col gap-7">
          {series.map((s) => {
            const card = cards?.find((c) => c.action.tokenOut === s.tokenId && c.status === "armed") ?? cards?.find((c) => c.action.tokenOut === s.tokenId);
            const rule = ruleFromEvals(events, s.tokenId) ?? (card ? { thresholdPct: card.conditions.priceChangePct, windowMin: card.conditions.windowMin } : null);
            return <TokenPrice key={s.tokenId} series={s} line={triggerLine(s, rule)} />;
          })}
        </ul>
      )}
    </Tile>
  );
}

const W = 300;
const H = 96;

function TokenPrice({ series, line }: { series: PriceSeries; line: TriggerLine | null }) {
  const id = `px${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [hover, setHover] = useState<number | null>(null);
  const pts = series.points;
  const last = pts[pts.length - 1]!;
  const first = pts[0]!;
  const change = first.price > 0 ? ((last.price - first.price) / first.price) * 100 : 0;
  const values = pts.map((p) => p.price).concat(line ? [line.price] : []);
  const lo0 = Math.min(...values);
  const hi0 = Math.max(...values);
  const pad = Math.max((hi0 - lo0) * 0.15, hi0 * 0.002);
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const t0 = first.t;
  const t1 = Math.max(last.t, t0 + 1);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const path = pts.length === 1 ? `M 0 ${y(last.price)} L ${W} ${y(last.price)}` : pts.map((p, i) => `${i ? "L" : "M"} ${x(p.t).toFixed(1)} ${y(p.price).toFixed(1)}`).join(" ");
  const area = `${path} L ${pts.length === 1 ? W : x(last.t)} ${H} L 0 ${H} Z`;
  const hp = hover !== null ? pts[hover] : null;

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i]!.t - t) < Math.abs(pts[best]!.t - t)) best = i;
    setHover(best);
  };

  return (
    <li>
      <div className="flex items-center gap-3">
        <TokenLogo symbol={series.symbol} tokenId={series.tokenId} size={32} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-5 font-medium text-ink">{series.symbol}</p>
          <p className="font-mono text-[12px] leading-4 text-sub">{series.tokenId}</p>
        </div>
        <div className="text-right">
          <p className="money text-[24px] leading-7 text-ink">{num(hp?.price ?? last.price, 6)}</p>
          <p className="text-[12px] leading-4 text-sub tabular-nums">{hp ? clock(hp.t) : `HBAR · ${pct(change)}`}</p>
        </div>
      </div>
      <div className="relative mt-4 touch-none" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block w-full overflow-visible"
          style={{ height: H }}
          role="img"
          aria-label={`${series.symbol} price over ${pts.length} reads, now ${num(last.price, 6)} HBAR${line ? `; the card fires at ${num(line.price, 6)} HBAR` : ""}.`}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--cyan-soft)" stopOpacity="1" />
              <stop offset="1" stopColor="var(--cyan-soft)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${id})`} />
          {line ? <line x1={0} x2={W} y1={y(line.price)} y2={y(line.price)} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.25} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" /> : null}
          <path d={path} fill="none" stroke="var(--cyan)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          {hp ? <line x1={x(hp.t)} x2={x(hp.t)} y1={0} y2={H} stroke="var(--sub)" strokeOpacity={0.5} strokeWidth={1} vectorEffect="non-scaling-stroke" /> : null}
        </svg>
        {/* The point is drawn in HTML so it stays round when the chart stretches. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan ring-2 ring-tile"
          style={{ left: `${(x((hp ?? last).t) / W) * 100}%`, top: y((hp ?? last).price) }}
        />
      </div>
      <p className="mt-2 flex justify-between gap-3 text-[12px] leading-4 text-sub tabular-nums">
        <span>{clock(first.t)}</span>
        {line ? (
          <span className="truncate text-right">
            Fires at {num(line.price, 6)} ({pct(line.thresholdPct)} in {minutes(line.windowMin)})
          </span>
        ) : (
          <span>Now</span>
        )}
      </p>
    </li>
  );
}
