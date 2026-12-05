"use client";

import { Skeleton } from "@/components/skeleton";
import { StackedColumns, TimeChart } from "./chart";
import { NumberMorph } from "./number-morph";
import { Panel } from "./panel";
import { bucketLabel, count, niceTicks } from "./scale";
import { RANGES, VERDICTS, type ActivityResponse, type Frame, type Range } from "./types";

export const verdictColor = (v: string) => `var(--viz-${v})`;

export function DecisionsPanel({
  data,
  frame,
  range,
  order,
  className,
}: {
  data: ActivityResponse["decisions"] | null;
  frame: Frame | null;
  range: Range;
  order: number;
  className?: string;
}) {
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const totals = { allow: 0, ask: 0, refuse: 0 };
  for (const b of data ?? []) {
    totals.allow += b.allow;
    totals.ask += b.ask;
    totals.refuse += b.refuse;
  }
  const total = totals.allow + totals.ask + totals.refuse;
  const max = Math.max(0, ...(data ?? []).map((b) => b.allow + b.ask + b.refuse));

  return (
    <Panel
      id="decisions"
      title="Decisions"
      hint="When a card fires, your Charter allows it, asks you, or refuses."
      order={order}
      className={className}
    >
      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2" aria-label={`Totals over ${spoken}`}>
        {VERDICTS.map((v) => (
          <li key={v.id} className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: verdictColor(v.id) }} />
            <span className="text-[13px] text-sub">{v.label}</span>
            <span className="text-[15px] font-medium text-ink tabular-nums">
              {data ? <NumberMorph value={count(totals[v.id])} /> : <Skeleton className="inline-block h-3 w-4 align-middle" radius={3} />}
            </span>
          </li>
        ))}
      </ul>
      <div className="relative mt-4">
        {data && frame ? (
          <>
            <TimeChart
              frame={frame}
              range={range}
              height={208}
              yTicks={niceTicks(Math.max(max, 4), 4, true)}
              label={`Decisions per interval over ${spoken}, stacked by outcome`}
              tip={(i) => {
                const b = data[i];
                if (!b) return null;
                return {
                  title: "",
                  rows: VERDICTS.map((v) => ({ key: verdictColor(v.id), label: v.word, value: count(b[v.id]) })),
                };
              }}
            >
              {(g) => (
                <StackedColumns
                  g={g}
                  values={data.map((b) => [b.allow, b.ask, b.refuse])}
                  colors={VERDICTS.map((v) => verdictColor(v.id))}
                />
              )}
            </TimeChart>
            {total === 0 ? (
              <p className="pointer-events-none absolute inset-x-0 top-[72px] px-6 text-center text-[15px] text-balance text-text2">
                No decisions in {spoken}.
                <span className="mt-1 block text-[13px] text-grey">The agent only decides when a card&apos;s conditions are met.</span>
              </p>
            ) : null}
            <table className="sr-only">
              <caption>Decisions per interval</caption>
              <thead>
                <tr>
                  <th>From</th>
                  {VERDICTS.map((v) => (
                    <th key={v.id}>{v.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data
                  .map((b, i) => ({ b, i }))
                  .filter(({ b }) => b.allow + b.ask + b.refuse > 0)
                  .map(({ b, i }) => (
                    <tr key={b.bucket}>
                      <td>{bucketLabel(frame.from + i * frame.bucketMs, frame.bucketMs, range)}</td>
                      <td>{b.allow}</td>
                      <td>{b.ask}</td>
                      <td>{b.refuse}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </>
        ) : (
          <Skeleton className="h-[208px] w-full" radius={8} />
        )}
      </div>
    </Panel>
  );
}
