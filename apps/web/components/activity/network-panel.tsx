"use client";

import { Skeleton } from "@/components/skeleton";
import { Columns, StackedColumns, TimeChart } from "./chart";
import { verdictColor } from "./decisions-panel";
import { NumberMorph } from "./number-morph";
import { Panel } from "./panel";
import { ago, count, hbar, niceTicks } from "./scale";
import { RANGES, VERDICTS, type Frame, type NetworkResponse, type Range } from "./types";

const rate = (n: number) => (n === 0 ? "0" : n < 0.01 ? "<0.01" : n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : 0 }));

export function NetworkPanel({
  data,
  range,
  now,
  order,
  className,
}: {
  data: NetworkResponse | null;
  range: Range;
  now: number;
  order: number;
  className?: string;
}) {
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const frame: Frame | null = data ? { from: Date.parse(data.from), bucketMs: data.bucketMs, n: data.series.length } : null;
  const perMin = data ? data.decisionsPerMin.allow + data.decisionsPerMin.ask + data.decisionsPerMin.refuse : 0;
  const last = data?.lastTickAt ? ago(now - Date.parse(data.lastTickAt)) : null;

  // Counts roll to their new value; rates, balances and ages are plain text.
  const figures: { id: string; label: string; value: string | null; unit?: string; sub?: string; roll?: boolean }[] = data
    ? [
        { id: "vaults", label: "Vaults watched", value: count(data.vaults), roll: true },
        { id: "armed", label: "Armed cards", value: count(data.armedCards), roll: true },
        { id: "ticks", label: "Checks a minute", value: rate(data.ticksPerMin) },
        {
          id: "decisions",
          label: "Decisions a minute",
          value: rate(perMin),
          sub: `${count(data.decisions.allow)} allowed, ${count(data.decisions.ask)} asked, ${count(data.decisions.refuse)} refused`,
        },
        { id: "agent", label: "Agent balance", value: data.agentBalanceHbar === null ? null : hbar(data.agentBalanceHbar), unit: "HBAR", sub: "Pays for gas" },
        { id: "hcs", label: "Messages on HCS", value: data.hcsMessages === null ? null : count(data.hcsMessages), sub: "The public log", roll: true },
        { id: "last", label: "Last check", value: last ? String(last.value) : null, unit: last ? `${last.unit} ago` : undefined },
      ]
    : [];

  return (
    <Panel id="network" title="Everyone on Alter" order={order} className={className}>
      {!data || !frame ? (
        <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4 xl:grid-cols-7" aria-hidden="true">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i}>
              <Skeleton className="h-3 w-20" radius={3} />
              <Skeleton className="mt-2.5 h-6 w-14" radius={5} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-5 sm:grid-cols-4 xl:grid-cols-7">
            {figures.map((f) => (
              <div key={f.id} className="min-w-0">
                <dt className="text-[12px] leading-4 text-grey">{f.label}</dt>
                <dd className="mt-1.5 flex items-baseline gap-1">
                  <span className="text-[24px] leading-none font-medium tracking-[-0.02em] text-ink">
                    {f.value === null ? <span className="text-grey">Unknown</span> : f.roll ? <NumberMorph value={f.value} /> : <span className="tabular-nums">{f.value}</span>}
                  </span>
                  {f.unit && f.value !== null ? <span className="text-[13px] text-sub">{f.unit}</span> : null}
                </dd>
                {f.sub ? <p className="mt-1 text-[12px] leading-4 text-pretty text-grey">{f.sub}</p> : null}
              </div>
            ))}
          </dl>
          <div className="mt-6 grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[12px] text-grey">Checks</p>
              <TimeChart
                frame={frame}
                range={range}
                height={36}
                compact
                yTicks={[0, 1]}
                yDomain={[0, Math.max(1, ...data.series.map((s) => s.ticks))]}
                label={`Checks by all vaults per interval over ${spoken}`}
                tip={(i) => ({ rows: [{ label: "Checks", value: count(data.series[i]?.ticks ?? 0) }] })}
              >
                {(g) => <Columns g={g} values={data.series.map((s) => s.ticks)} color="var(--viz-muted)" />}
              </TimeChart>
            </div>
            <div>
              <p className="mb-1.5 text-[12px] text-grey">Decisions</p>
              <TimeChart
                frame={frame}
                range={range}
                height={36}
                compact
                yTicks={niceTicks(1, 1)}
                yDomain={[0, Math.max(1, ...data.series.map((s) => s.allow + s.ask + s.refuse))]}
                label={`Decisions by all vaults per interval over ${spoken}`}
                tip={(i) => {
                  const s = data.series[i];
                  return s ? { rows: VERDICTS.map((v) => ({ key: verdictColor(v.id), label: v.label, value: count(s[v.id]) })) } : null;
                }}
              >
                {(g) => (
                  <StackedColumns
                    g={g}
                    values={data.series.map((s) => [s.allow, s.ask, s.refuse])}
                    colors={VERDICTS.map((v) => verdictColor(v.id))}
                  />
                )}
              </TimeChart>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}
