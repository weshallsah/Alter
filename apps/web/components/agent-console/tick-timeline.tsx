"use client";

import { useMemo, useState } from "react";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import type { AgentEvent } from "@/lib/agent-events";
import { cx } from "@/lib/cx";
import { clock, msText, tickBars, type TickBar } from "./model";
import { KIND_LABEL } from "./sentence";
import { Dot, Empty } from "./ui";

const H = 200;
/** Log scale floor and ticks: a 300 ms tick and a 9 s swap both stay readable. */
const FLOOR = 10;
const GRID = [100, 1000, 10_000];
const STATUS_COLOR = { ok: "var(--cyan)", skip: "var(--sub)", fail: "var(--refuse)" } as const;

/** Each bar one tick, as tall as it took; the newest saturated, the rest a 30% tint. Hover shows its steps. */
export function TickTimeline({ index, className, tickEnds, buffer, loading }: { index: number; className?: string; tickEnds: AgentEvent[]; buffer: AgentEvent[]; loading: boolean }) {
  const bars = useMemo(() => tickBars(tickEnds, buffer, 90), [tickEnds, buffer]);
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(1000, ...bars.map((b) => b.ms));
  const scale = niceCeil(top);
  const y = (ms: number) => (Math.log10(Math.max(FLOOR, ms) / FLOOR) / Math.log10(scale / FLOOR)) * H;
  const p95 = percentile(bars.filter((b) => b.status !== "skip").map((b) => b.ms), 0.95);
  const shown = hover !== null ? bars[hover] : null;

  return (
    <Tile index={index} label="Tick timeline" className={cx("flex flex-col", className)}>
      <TileHead title="Tick timeline">{bars.length ? <Chip>Last {bars.length} ticks</Chip> : null}</TileHead>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-sub">
        <li>
          <Dot color={STATUS_COLOR.ok}>Done</Dot>
        </li>
        <li>
          <Dot color={STATUS_COLOR.skip}>Skipped (lock held)</Dot>
        </li>
        <li>
          <Dot color={STATUS_COLOR.fail}>Failed</Dot>
        </li>
        {p95 !== null ? (
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-3 border-t border-dashed border-sub" />p95 {msText(p95)}
          </li>
        ) : null}
        <li className="sm:ml-auto">Log scale · hover a bar for its steps</li>
      </ul>
      <div className="mt-auto pt-6">
        {loading ? (
          <Loading label="Loading ticks">
            <Skeleton height={H + 24} radius={12} />
          </Loading>
        ) : bars.length === 0 ? (
          <div className="flex items-center justify-center" style={{ height: H + 24 }}>
            <Empty className="text-center">No ticks yet: the agent checks every 5 s.</Empty>
          </div>
        ) : (
          <div className="flex gap-3">
            <div className="relative w-11 flex-none text-right text-[12px] leading-4 text-sub tabular-nums" style={{ height: H }} aria-hidden="true">
              {GRID.filter((g) => g < scale).map((g) => (
                <span key={g} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: y(g) }}>
                  {g >= 1000 ? `${g / 1000} s` : `${g} ms`}
                </span>
              ))}
            </div>
            <div className="relative min-w-0 flex-1">
              <div
                role="img"
                aria-label={`The last ${bars.length} ticks; the newest took ${msText(bars[bars.length - 1]!.ms)}, p95 ${msText(p95)}.`}
                className="relative flex items-end gap-[2px] border-b border-line"
                style={{ height: H }}
                onPointerLeave={() => setHover(null)}
              >
                {GRID.filter((g) => g < scale).map((g) => (
                  <span key={g} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ bottom: y(g) }} />
                ))}
                {p95 !== null ? (
                  <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-dashed border-sub/70" style={{ bottom: y(p95) }} />
                ) : null}
                {bars.map((b, i) => {
                  const last = i === bars.length - 1;
                  const on = hover === null ? last : hover === i;
                  return (
                    <span
                      key={b.tickId}
                      className="relative flex h-full min-w-0 flex-1 items-end"
                      onPointerEnter={() => setHover(i)}
                      onPointerDown={() => setHover(i)}
                    >
                      <span
                        className="w-full rounded-t-[4px] transition-opacity duration-150"
                        style={{ height: Math.max(3, y(b.ms)), background: STATUS_COLOR[b.status], opacity: on ? 1 : 0.3 }}
                      />
                    </span>
                  );
                })}
              </div>
              <div className="mt-2 flex justify-between text-[12px] leading-4 text-sub tabular-nums">
                <span>{clock(bars[0]!.at)}</span>
                <span>Now</span>
              </div>
              {shown ? <TickTip bar={shown} left={(hover! + 0.5) / bars.length} /> : null}
            </div>
          </div>
        )}
      </div>
    </Tile>
  );
}

function TickTip({ bar, left }: { bar: TickBar; left: number }) {
  const total = bar.breakdown.reduce((s, b) => s + b.ms, 0) || 1;
  return (
    <div
      role="tooltip"
      className={cx("pointer-events-none absolute top-0 z-10 w-[240px] rounded-[16px] bg-menu p-3 text-[13px] shadow-menu", left > 0.5 ? "-translate-x-[calc(100%+10px)]" : "translate-x-[10px]")}
      style={{ left: `${left * 100}%` }}
    >
      <p className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-ink tabular-nums">{clock(bar.at)}</span>
        <span className="text-ink tabular-nums">{msText(bar.ms)}</span>
      </p>
      <p className="mt-0.5 text-[12px] text-sub">
        {bar.status === "skip"
          ? "Skipped: another worker held the lock"
          : `${bar.detail.vaultsRead} vault${bar.detail.vaultsRead === 1 ? "" : "s"} · ${bar.detail.cardsEvaluated} card${bar.detail.cardsEvaluated === 1 ? "" : "s"} · ${bar.detail.triggers} trigger${bar.detail.triggers === 1 ? "" : "s"}${bar.detail.error ? ` · ${bar.detail.error} error` : ""}`}
      </p>
      {bar.breakdown.length ? (
        <ul className="mt-2 flex flex-col gap-1.5">
          {bar.breakdown.map((b) => (
            <li key={b.kind} className="grid grid-cols-[1fr_auto] items-center gap-x-2">
              <span className="text-ink">
                {KIND_LABEL[b.kind]}
                {b.count > 1 ? <span className="text-sub"> ×{b.count}</span> : null}
              </span>
              <span className="text-sub tabular-nums">{msText(b.ms)}</span>
              <span aria-hidden="true" className="col-span-2 h-1 rounded-full bg-tile-hi">
                <span className="block h-full rounded-full bg-cyan" style={{ width: `${Math.max(3, (b.ms / total) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[12px] text-sub">Step times are kept for recent ticks only.</p>
      )}
    </div>
  );
}

function niceCeil(n: number): number {
  const steps = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10_000, 20_000, 30_000, 60_000];
  return steps.find((s) => s >= n) ?? Math.ceil(n / 60_000) * 60_000;
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!;
}
