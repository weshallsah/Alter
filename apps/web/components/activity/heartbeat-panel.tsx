"use client";

import { Skeleton, SkeletonText } from "@/components/skeleton";
import { cx } from "@/lib/cx";
import { Columns, TimeChart } from "./chart";
import { Panel, PanelEmpty } from "./panel";
import { ago, agoText, count, niceTicks } from "./scale";
import { RANGES, type ActivityResponse, type Frame, type Range } from "./types";

/** Past this, the agent counts as not checking in. The worker ticks every few seconds. */
const QUIET_MS = 60_000;

/** "every 5 s" from checks in a span; null when there were too few to say. */
export function everyText(checks: number, spanMs: number): string | null {
  if (checks < 2 || !(spanMs > 0)) return null;
  const s = spanMs / checks / 1000;
  if (s < 60) return `every ${Math.max(1, Math.round(s))} s`;
  return `every ${Math.round(s / 60)} min`;
}

/** The agent's pulse as one quiet line: "Checked 4 s ago · every 5 s". The age is plain text, never a rolling number. */
export function HeartbeatLine({ lastTickAt, every, now }: { lastTickAt: string | null | undefined; every: string | null; now: number }) {
  if (lastTickAt === undefined) return <SkeletonText size={13} width={170} />;
  if (lastTickAt === null) return <p className="text-[13px] leading-[18px] text-sub">The agent hasn&apos;t checked in yet</p>;
  const age = Math.max(0, now - Date.parse(lastTickAt));
  const quiet = age > QUIET_MS;
  const a = ago(age);
  return (
    <p className="flex items-center gap-2 text-[13px] leading-[18px] text-sub" role="status" aria-live="off">
      <span aria-hidden="true" className={cx("size-2 flex-none rounded-full", quiet ? "bg-[var(--viz-ask)]" : "live-dot bg-accent")} />
      <span className="tabular-nums">
        {quiet ? "Not checking in · last check " : "Checked "}
        {a.value} {a.unit} ago
        {!quiet && every ? ` · ${every}` : ""}
      </span>
    </p>
  );
}

/** Advanced: how long each check takes, checks over time, and errors. */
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
  const counts = data?.ticks.map((t) => t.count) ?? [];
  const errors = data?.ticks.reduce((n, t) => n + t.errors, 0) ?? 0;
  const latest = data?.errors[0];

  return (
    <Panel id="heartbeat" title="Heartbeat" order={order} className={className}>
      {!data || !frame ? (
        <div className="mt-4" aria-hidden="true">
          <SkeletonText size={15} width="46%" />
          <Skeleton className="mt-4 h-[48px] w-full" radius={6} />
          <div className="mt-4">
            <SkeletonText size={13} width="40%" />
          </div>
        </div>
      ) : data.lastTickAt === null ? (
        <PanelEmpty className="min-h-[150px]" title="The agent hasn't checked in yet." />
      ) : (
        <>
          <p className="mt-3 text-[15px] leading-5 tracking-[-0.01em] text-ink tabular-nums">
            {data.avgMs !== null ? `About ${count(data.avgMs)} ms a check` : "No timing yet"}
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
                rows: [
                  { label: t.count === 1 ? "Check" : "Checks", value: count(t.count) },
                  ...(t.ms !== null ? [{ label: "Average", value: `${count(t.ms)} ms` }] : []),
                  { label: t.vaults === 1 ? "Vault read" : "Vaults read", value: count(t.vaults) },
                  ...(t.errors ? [{ key: "var(--viz-refuse)", label: t.errors === 1 ? "Error" : "Errors", value: count(t.errors) }] : []),
                ],
                note: t.error,
              };
            }}
          >
            {(g) => (
              <>
                <Columns g={g} values={counts} color="var(--viz-muted)" accent={counts.length - 1} accentColor="var(--viz-muted-hi)" />
                {data.ticks.map((t, i) => (t.errors ? <circle key={i} cx={g.x(i)} cy={g.top + 3} r={2.5} fill="var(--viz-refuse)" /> : null))}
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
