"use client";

import { motion, useReducedMotion } from "motion/react";
import { Skeleton, SkeletonText } from "@/components/skeleton";
import { useAdvanced } from "@/lib/advanced";
import { spring } from "@/lib/motion";
import { Columns, TimeChart } from "./chart";
import { Panel } from "./panel";
import { ago, hbar, niceTicks } from "./scale";
import { RANGES, type ActivityResponse, type Frame, type Range } from "./types";

export function SpendPanel({
  data,
  frame,
  range,
  now,
  order,
  className,
}: {
  data: ActivityResponse["spend"] | null;
  frame: Frame | null;
  range: Range;
  now: number;
  order: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const advanced = useAdvanced();
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const cap = data?.cap ?? null;
  const share = cap && cap > 0 ? Math.min(1, (data?.today ?? 0) / cap) : 0;
  const fill = share >= 1 ? "var(--viz-refuse)" : share >= 0.8 ? "var(--viz-ask)" : "var(--viz-allow)";
  const series = data?.series.map((s) => s.hbar) ?? [];
  const spentInRange = series.reduce((a, b) => a + b, 0);
  const resets = data ? ago(Date.parse(data.resetsAt) - now) : null;

  return (
    <Panel id="spend" title="Spent today" order={order} className={className}>
      {!data || !frame ? (
        <div className="mt-4" aria-hidden="true">
          <Skeleton className="h-[40px] w-[170px]" radius={8} />
          <div className="mt-3">
            <SkeletonText size={13} width="46%" />
          </div>
          <Skeleton className="mt-4 h-2 w-full" radius={4} />
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-2">
            <span className="text-[40px] leading-none font-medium tracking-[-0.03em] text-ink tabular-nums">{hbar(data.today)}</span>
            <span className="text-[17px] tracking-[-0.01em] text-sub">{cap !== null ? `of ${hbar(cap)} HBAR` : "HBAR"}</span>
          </div>
          <p className="mt-2 text-[13px] leading-[18px] text-sub">
            {cap === null
              ? "No daily cap yet. It is set when your vault is made."
              : `${Math.round(share * 100)}% of today's cap${resets ? ` · resets in ${resets.value} ${resets.unit}` : ""}${advanced && data.perTrade !== null ? ` · ${hbar(data.perTrade)} HBAR a trade` : ""}`}
          </p>
          <div
            className="relative mt-4 h-2 overflow-hidden rounded-full bg-[var(--viz-track)]"
            role="meter"
            aria-label="Spent today against the daily cap"
            aria-valuemin={0}
            aria-valuemax={cap ?? 0}
            aria-valuenow={data.today}
          >
            <motion.span
              className="absolute inset-y-0 left-0 w-full origin-left rounded-full"
              style={{ background: fill }}
              initial={false}
              animate={{ transform: `scaleX(${share})` }}
              transition={reduce ? { duration: 0 } : spring}
            />
          </div>
          {advanced ? (
            <>
              <TimeChart
                className="mt-4"
                frame={frame}
                range={range}
                height={40}
                compact
                yTicks={niceTicks(Math.max(...series, 0.0001), 2)}
                yDomain={[0, Math.max(...series, 0.0001)]}
                label={`HBAR spent per interval over ${spoken}`}
                tip={(i) => ({ rows: [{ key: "var(--viz-allow)", label: "HBAR spent", value: hbar(series[i] ?? 0) }] })}
              >
                {(g) => <Columns g={g} values={series} color="var(--viz-allow)" minH={3} />}
              </TimeChart>
              <p className="mt-3 text-[13px] leading-[18px] text-grey">
                {spentInRange > 0 ? `${hbar(spentInRange)} HBAR spent by allowed trades in ${spoken}.` : `No trades went through in ${spoken}.`}
              </p>
            </>
          ) : null}
        </>
      )}
    </Panel>
  );
}
