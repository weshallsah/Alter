"use client";

import type { AgentSummary, ErrorCategory } from "@alter/core";
import { useMemo } from "react";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import type { AgentEvent } from "@/lib/agent-events";
import { cx } from "@/lib/cx";
import { clock, latestProblems, type Range } from "./model";
import { describe, describeText, KIND_LABEL, type SentenceContext } from "./sentence";
import { Empty, Sentence, StepIcon } from "./ui";

const CATEGORIES: { id: ErrorCategory; label: string }[] = [
  { id: "mirror", label: "Mirror" },
  { id: "hcs", label: "HCS" },
  { id: "swap", label: "Swap" },
  { id: "other", label: "Other" },
];

/** Errors by kind over the range, and the latest failed steps. */
export function ErrorsPanel({
  index,
  className,
  counts,
  events,
  ctx,
  range,
  loading,
}: {
  index: number;
  className?: string;
  counts: AgentSummary["errors"] | null;
  events: AgentEvent[];
  ctx: SentenceContext;
  range: Range;
  loading: boolean;
}) {
  // The same failure again and again reads as one row with a count.
  const latest = useMemo(() => {
    const groups = new Map<string, { ev: AgentEvent; count: number }>();
    for (const e of latestProblems(events, 60)) {
      const key = `${e.kind}|${describeText(e, ctx)}`;
      const g = groups.get(key);
      if (g) g.count += 1;
      else groups.set(key, { ev: e, count: 1 });
    }
    return [...groups.values()].slice(0, 3);
  }, [events, ctx]);
  const total = counts ? CATEGORIES.reduce((s, c) => s + (counts[c.id] ?? 0), 0) : null;
  return (
    <Tile index={index} label="Errors" className={className}>
      <TileHead title="Errors">{total !== null ? <Chip>{total} in {range}</Chip> : null}</TileHead>
      {loading ? (
        <Loading label="Loading errors" className="mt-5 grid grid-cols-4 gap-2">
          {CATEGORIES.map((c) => (
            <Skeleton key={c.id} height={52} radius={10} />
          ))}
        </Loading>
      ) : (
        <dl className="mt-5 grid grid-cols-4 gap-2">
          {CATEGORIES.map((c) => {
            const n = counts?.[c.id] ?? 0;
            return (
              <div key={c.id} className="min-w-0">
                <dt className="text-[13px] leading-[18px] text-sub">{c.label}</dt>
                <dd className={cx("money mt-1 text-[32px] leading-9", n > 0 ? "text-ink" : "text-sub")}>{counts ? n : "–"}</dd>
              </div>
            );
          })}
        </dl>
      )}
      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-[13px] leading-[18px] text-sub">Latest</h3>
        {latest.length === 0 ? (
          <Empty className="mt-2 !text-[14px]">No errors in the recent steps. When a read or write fails, it shows up here.</Empty>
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
            {latest.map(({ ev: e, count }) => (
              <li key={e.id} className="grid grid-cols-[28px_1fr] gap-x-3">
                <StepIcon kind={e.kind} status="fail" />
                <div className="min-w-0">
                  <p className="text-[12px] leading-4 text-sub tabular-nums">
                    {clock(e.at)} · {KIND_LABEL[e.kind]}
                    {count > 1 ? ` · ${count} times recently` : ""}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-[18px] break-words text-ink">
                    <Sentence parts={describe(e, ctx)} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Tile>
  );
}
