"use client";

import { Skeleton, SkeletonText } from "@/components/skeleton";
import { Columns, TimeChart } from "./chart";
import { NumberMorph } from "./number-morph";
import { Panel, PanelEmpty } from "./panel";
import { ago, agoText, count, niceTicks } from "./scale";
import { RANGES, type ActivityResponse, type Frame, type Range } from "./types";

/** Past this, the agent counts as not checking in. The worker ticks every few seconds. */
const QUIET_MS = 60_000;

export function HeartbeatPanel({
  data,
  frame,
  range,
  now,
  order,
  className,
}: {
  data: ActivityResponse["heartbeat"] | null;
  frame: Frame | null;
  range: Range;
  now: number;
  order: number;
  className?: string;
}) {
  const spoken = RANGES.find((r) => r.id === range)!.spoken;
  const last = data?.lastTickAt ? Date.parse(data.lastTickAt) : null;
  const age = last === null ? null : now - last;
  const quiet = age !== null && age > QUIET_MS;
  const counts = data?.ticks.map((t) => t.count) ?? [];
  const errors = data?.ticks.reduce((n, t) => n + t.errors, 0) ?? 0;
  const latest = data?.errors[0];
  const a = age === null ? null : ago(age);

  return (
    <Panel id="heartbeat" title="Heartbeat" hint="Each check reads prices and your vault." order={order} className={className}>
      {!data || !frame ? (
        <div className="mt-5" aria-hidden="true">
          <Skeleton className="h-[46px] w-[150px]" radius={8} />
          <div className="mt-3">
            <SkeletonText size={13} width="52%" />
          </div>
          <Skeleton className="mt-5 h-[48px] w-full" radius={6} />
          <div className="mt-4">
            <SkeletonText size={13} width="40%" />
          </div>
        </div>
      ) : last === null ? (
        <PanelEmpty className="min-h-[170px]" title="The agent hasn't checked in yet." hint="When the worker runs, every check shows up here." />
      ) : (
        <>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="text-[44px] leading-none font-medium tracking-[-0.03em] text-ink">
              <NumberMorph value={String(a!.value)} />
            </span>
            <span className="text-[17px] tracking-[-0.01em] text-sub">{a!.unit} ago</span>
          </div>
          <p className="mt-2 flex items-center gap-2 text-[13px] leading-[18px] text-sub">
            <span
              aria-hidden="true"
              className={quiet ? "size-2 rounded-full bg-[var(--viz-ask)]" : "live-dot size-2 rounded-full bg-accent"}
            />
            {quiet ? `Not checking in. Last check ${agoText(age!)}.` : `Checking in${data.avgMs !== null ? `, about ${count(data.avgMs)} ms a check` : ""}.`}
          </p>
          <TimeChart
            className="mt-4"
            frame={frame}
            range={range}
            height={48}
            compact
            yTicks={niceTicks(Math.max(1, ...counts), 2, true)}
            yDomain={[0, Math.max(1, ...counts)]}
            label={`Checks per interval over ${spoken}`}
            tip={(i) => {
              const t = data.ticks[i];
              if (!t) return null;
              return {
                title: "",
                rows: [
                  { label: t.count === 1 ? "check" : "checks", value: count(t.count) },
                  ...(t.ms !== null ? [{ label: "average", value: `${count(t.ms)} ms` }] : []),
                  { label: t.vaults === 1 ? "vault read" : "vaults read", value: count(t.vaults) },
                  ...(t.errors ? [{ key: "var(--viz-refuse)", label: t.errors === 1 ? "error" : "errors", value: count(t.errors) }] : []),
                ],
                note: t.error,
              };
            }}
          >
            {(g) => (
              <>
                <Columns g={g} values={counts} color="var(--viz-muted)" accent={counts.length - 1} accentColor="var(--viz-muted-hi)" />
                {data.ticks.map((t, i) =>
                  t.errors ? <circle key={i} cx={g.x(i)} cy={g.top + 3} r={2.5} fill="var(--viz-refuse)" /> : null,
                )}
              </>
            )}
          </TimeChart>
          <p className="mt-3 truncate text-[13px] leading-[18px] text-grey">
            {errors === 0 || !latest ? (
              `No errors in ${spoken}.`
            ) : (
              <>
                <span className="text-text2">{errors === 1 ? "1 error" : `${count(errors)} errors`}</span>, latest {agoText(now - Date.parse(latest.at))}: {latest.error}
              </>
            )}
          </p>
        </>
      )}
    </Panel>
  );
}
