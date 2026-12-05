"use client";

import type { Verdict } from "@alter/core";
import { useMemo, useState } from "react";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import type { AgentEvent } from "@/lib/agent-events";
import { cx } from "@/lib/cx";
import { decisionBuckets, hm, type Range } from "./model";
import { Dot, Empty, PanelError, VERDICT } from "./ui";

const H = 168;
const ORDER: Verdict[] = ["allow", "ask", "refuse"];

/** Allowed, asked and refused per bucket, stacked with gaps; hover a bar for its counts. */
export function DecisionMix({ index, className, events, range, loading, error }: { index: number; className?: string; events: AgentEvent[]; range: Range; loading: boolean; error: string | null }) {
  const minute = Math.floor(Date.now() / 60_000);
  const { size, buckets } = useMemo(() => decisionBuckets(events, range, minute * 60_000), [events, range, minute]);
  const [hover, setHover] = useState<number | null>(null);
  const totals = buckets.map((b) => b.allow + b.ask + b.refuse);
  const sum = totals.reduce((a, b) => a + b, 0);
  const top = Math.max(2, ...totals);
  const shown = hover !== null ? buckets[hover]! : null;
  const label = size === 300_000 ? "5-minute buckets" : "Hourly buckets";

  return (
    <Tile index={index} label="Decision mix" className={cx("flex flex-col", className)}>
      <TileHead title="Decision mix">{!loading ? <Chip>{sum} in {range}</Chip> : null}</TileHead>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-sub">
        {ORDER.map((v) => (
          <li key={v}>
            <Dot color={VERDICT[v].color}>{VERDICT[v].label}</Dot>
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-6">
        {loading ? (
          <Loading label="Loading decisions">
            <Skeleton height={H + 24} radius={12} />
          </Loading>
        ) : error && sum === 0 ? (
          <div className="flex items-center" style={{ height: H + 24 }}>
            <PanelError>Decisions could not load: {error}</PanelError>
          </div>
        ) : (
          <div className="relative">
            <div className="relative flex items-end gap-[3px] border-b border-line" style={{ height: H }} onPointerLeave={() => setHover(null)} role="img" aria-label={`${sum} decisions in ${label.toLowerCase()}.`}>
              {sum === 0 ? (
                <div className="absolute inset-0 flex items-center justify-center px-2">
                  <Empty className="text-center !text-[14px]">No decisions yet. One shows up when a card fires.</Empty>
                </div>
              ) : null}
              {buckets.map((b, i) => (
                <span key={b.start} className="flex h-full min-w-0 flex-1 flex-col-reverse items-center" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
                  {ORDER.filter((v) => b[v] > 0).map((v) => (
                    <span
                      key={v}
                      className={cx("w-full max-w-[22px] rounded-[4px] transition-opacity duration-150", hover !== null && hover !== i && "opacity-40")}
                      style={{ height: Math.max(4, (b[v] / top) * H - 2), marginTop: 2, background: VERDICT[v].color }}
                    />
                  ))}
                </span>
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[12px] leading-4 text-sub tabular-nums">
              <span>{hm(buckets[0]!.start)}</span>
              <span>{label}</span>
              <span>Now</span>
            </div>
            {shown ? (
              <div
                role="tooltip"
                className={cx(
                  "pointer-events-none absolute top-0 z-10 w-[168px] rounded-[16px] bg-menu p-3 text-[13px] shadow-menu",
                  hover! / buckets.length > 0.5 ? "-translate-x-[calc(100%+10px)]" : "translate-x-[10px]",
                )}
                style={{ left: `${((hover! + 0.5) / buckets.length) * 100}%` }}
              >
                <p className="font-medium text-ink tabular-nums">
                  {hm(shown.start)}–{hm(shown.start + size)}
                </p>
                <ul className="mt-1.5 flex flex-col gap-1">
                  {ORDER.map((v) => (
                    <li key={v} className="flex items-center justify-between gap-2">
                      <Dot color={VERDICT[v].color} className="text-sub">
                        {VERDICT[v].label}
                      </Dot>
                      <span className="text-ink tabular-nums">{shown[v]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Tile>
  );
}
