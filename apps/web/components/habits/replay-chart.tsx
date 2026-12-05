"use client";

import { animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { FoundHabit, ReplayReport } from "@/lib/types";
import { axisTicks, buildChart, clockTime, formatPrice, shortDate, type ChartMark, type PricePoint } from "./model";

const PLOT_H = 248;
const PAD_Y = 18;
const GUTTER = 64;
const AXIS_H = 32;
const DRAW_S = 1.6;
const TIP_W = 240;

export type MarkKind = "matched" | "extra" | "missed";

interface Point {
  kind: MarkKind;
  x: number;
  y: number;
  t: number;
  at: string;
  price: number;
  amountIn?: number;
}

const whatOf = (did: string): Record<MarkKind, string> => ({
  matched: `You ${did}, and Alter would have too`,
  extra: `Only Alter would have ${did}`,
  missed: `You ${did}; Alter would have skipped it`,
});

/** One mark per moment: a matched pair sits on your buy, a lone fire is "extra", a lone buy is "missed". */
function pointsOf(marks: ChartMark[]): Point[] {
  const out: Point[] = [];
  for (const m of marks) {
    const base = { x: m.x, y: m.y, t: m.t, at: m.at, price: m.price, amountIn: m.amountIn };
    if (m.kind === "buy") out.push({ ...base, kind: m.matched ? "matched" : "missed" });
    else if (!m.matched) out.push({ ...base, kind: "extra" });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The real price line with your buys and the card's would-be buys on it, a clean axis, and a tooltip per point. */
export function ReplayChart({
  prices,
  period,
  buys,
  replay,
  tokenSymbol,
  sell = false,
}: {
  prices: PricePoint[];
  period: { from: string; to: string };
  /** The owner's trades on the habit's side: buys, or sales for a sell habit. */
  buys: FoundHabit["buys"];
  replay: ReplayReport;
  tokenSymbol: string;
  sell?: boolean;
}) {
  const did = sell ? "sold" : "bought";
  const uid = useId().replace(/:/g, "");
  const clipId = `replay-reveal-${uid}`;
  const fillId = `replay-fill-${uid}`;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = Math.max(0, width - GUTTER);
  const model = useMemo(() => (plotW > 0 ? buildChart(prices, period, buys, replay, plotW, PLOT_H) : null), [prices, period, buys, replay, plotW]);
  const points = useMemo(() => (model ? pointsOf(model.marks) : []), [model]);

  const reduce = useReducedMotion();
  const progress = useMotionValue(0);
  const drawn = useRef(false);
  // Draw once, the first time the chart has a size; later replays (edits) swap the marks in place.
  useEffect(() => {
    if (!model || drawn.current) return;
    drawn.current = true;
    if (reduce) {
      progress.set(1);
      return;
    }
    const a = animate(progress, 1, { duration: DRAW_S, ease: [0.45, 0, 0.55, 1] });
    return () => a.stop();
  }, [model, reduce, progress]);

  const [active, setActive] = useState<number | null>(null);
  const shown = active !== null ? (points[active] ?? null) : null;

  function nearest(clientX: number): number | null {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return null;
    const x = clientX - rect.left - GUTTER;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.x - x) < Math.abs(points[best]!.x - x)) best = i;
    return Math.abs(points[best]!.x - x) <= 28 ? best : null;
  }
  const onMove = (e: PointerEvent) => setActive(nearest(e.clientX));
  function onKey(e: KeyboardEvent) {
    if (!points.length) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const d = e.key === "ArrowRight" ? 1 : -1;
      setActive((i) => (i === null ? (d > 0 ? 0 : points.length - 1) : Math.min(points.length - 1, Math.max(0, i + d))));
    } else if (e.key === "Escape") setActive(null);
  }

  const ticks = model ? axisTicks(model.min, model.max, 4) : [];
  const yOf = (p: number) => (model ? PAD_Y + (1 - (p - model.min) / (model.max - model.min)) * (PLOT_H - PAD_Y * 2) : 0);
  const times = model ? timeTicks(model.from, model.to, width < 520 ? 3 : 5) : [];
  const total = PLOT_H + AXIS_H;

  return (
    <figure className="m-0">
      <div
        ref={box}
        className="relative w-full touch-pan-y rounded-[16px] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
        style={{ height: total }}
        tabIndex={0}
        role="group"
        aria-label={chartLabel(replay, tokenSymbol, sell)}
        data-testid="replay-chart"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        {model ? (
          <svg width={width} height={total} viewBox={`0 0 ${width} ${total}`} aria-hidden="true" className="block overflow-visible">
            <defs>
              <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--cyan)" stopOpacity={0.28} />
                <stop offset="100%" stopColor="var(--cyan)" stopOpacity={0} />
              </linearGradient>
              <clipPath id={clipId}>
                <motion.rect x={-8} y={-10} width={plotW + 16} height={PLOT_H + 20} style={{ scaleX: progress, transformBox: "fill-box", transformOrigin: "0 0" }} />
              </clipPath>
            </defs>

            {ticks.map((p, i) => (
              <g key={i}>
                <line x1={GUTTER} x2={width} y1={yOf(p)} y2={yOf(p)} className="stroke-line" strokeWidth={1} />
                <text x={GUTTER - 12} y={yOf(p) + 4} textAnchor="end" className="fill-sub text-[12px] tabular-nums">
                  {tickText(p, ticks[1]! - ticks[0]!)}
                </text>
              </g>
            ))}
            {times.map((t, i) => (
              <text
                key={t.at}
                x={GUTTER + t.f * plotW}
                y={PLOT_H + 24}
                textAnchor={i === 0 ? "start" : i === times.length - 1 ? "end" : "middle"}
                className="fill-sub text-[12px] tabular-nums"
              >
                {clockTime(t.at)}
              </text>
            ))}

            <g transform={`translate(${GUTTER} 0)`}>
              <g clipPath={`url(#${clipId})`}>
                <path d={`${model.path}V${PLOT_H}H0Z`} fill={`url(#${fillId})`} />
                <path d={model.path} fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" />
              </g>
              {shown ? <line x1={shown.x} x2={shown.x} y1={0} y2={PLOT_H} className="stroke-ink" strokeOpacity={0.3} strokeDasharray="3 4" /> : null}
              {points.map((p, i) => (
                <Mark key={`${p.kind}-${p.at}`} p={p} progress={progress} on={i === active} />
              ))}
            </g>
          </svg>
        ) : null}

        {shown && model ? (
          <div
            role="status"
            className="pointer-events-none absolute z-10 rounded-[16px] bg-bg px-4 py-3 shadow-[var(--menu-lift)]"
            style={{
              width: TIP_W,
              left: Math.min(Math.max(GUTTER + shown.x - TIP_W / 2, 0), Math.max(0, width - TIP_W)),
              ...(shown.y > PLOT_H / 2 ? { bottom: total - shown.y + 18 } : { top: shown.y + 18 }),
            }}
          >
            <p className="text-[13px] leading-[18px] text-sub tabular-nums">
              {shortDate(shown.at)} · {clockTime(shown.at)}
            </p>
            <p className="mt-1 text-[15px] leading-5 font-medium text-ink">{whatOf(did)[shown.kind]}</p>
            <p className="mt-1 text-[13px] leading-[18px] whitespace-nowrap text-sub tabular-nums">
              {formatPrice(shown.price)}
              {" "}HBAR per {tokenSymbol}
              {shown.kind !== "extra" && shown.amountIn !== undefined ? ` · ${shown.amountIn} HBAR` : ""}
            </p>
          </div>
        ) : null}
      </div>

      <figcaption className="mt-5 flex flex-wrap items-center gap-2">
        <Legend kind="price" label={`${tokenSymbol} price`} />
        <Legend kind="matched" label="Matched" />
        <Legend kind="extra" label="Only Alter" />
        <Legend kind="missed" label="Missed" />
        <span className="ml-auto hidden text-[13px] leading-[18px] text-sub sm:inline">HBAR per {tokenSymbol}</span>
      </figcaption>
    </figure>
  );
}

/** Lime ring with your black dot inside when matched, an empty lime ring for Alter only, a hollow grey dot when missed. */
export function Glyph({ kind, x, y, on }: { kind: MarkKind; x: number; y: number; on?: boolean }) {
  if (kind === "missed") return <circle cx={x} cy={y} r={on ? 6.5 : 5} className="fill-tile stroke-sub" strokeWidth={1.6} />;
  const r = on ? 9 : 7;
  return (
    <>
      <circle cx={x} cy={y} r={r} fill="var(--lime)" stroke="#0a0a0a" strokeOpacity={0.55} strokeWidth={1} />
      <circle cx={x} cy={y} r={r * 0.43} className={kind === "matched" ? "fill-[#0a0a0a]" : "fill-tile"} />
    </>
  );
}

function Mark({ p, progress, on }: { p: Point; progress: MotionValue<number>; on: boolean }) {
  const shown = useTransform(progress, [Math.max(0, p.t - 0.01), p.t + 0.01], [0, 1]);
  return (
    <motion.g style={{ opacity: shown }}>
      <Glyph kind={p.kind} x={p.x} y={p.y} on={on} />
    </motion.g>
  );
}

function Legend({ kind, label }: { kind: MarkKind | "price"; label: string }) {
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full bg-bg px-3 text-[13px] text-ink">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {kind === "price" ? <path d="M1 11 H6 V6 H10 V9 H15" fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" /> : <Glyph kind={kind} x={8} y={8} />}
      </svg>
      {label}
    </span>
  );
}

/** Enough decimals that neighbouring ticks never read the same. */
function tickText(p: number, step: number): string {
  if (!(step > 0)) return formatPrice(p);
  const decimals = Math.min(10, Math.max(0, Math.ceil(-Math.log10(step))));
  return p.toFixed(decimals);
}

function timeTicks(from: string, to: string, count: number): { at: string; f: number }[] {
  const a = Date.parse(from);
  const b = Date.parse(to);
  return Array.from({ length: count }, (_, i) => {
    const f = i / (count - 1);
    return { at: new Date(a + (b - a) * f).toISOString(), f };
  });
}

function chartLabel(r: ReplayReport, symbol: string, sell: boolean): string {
  return `${symbol} price over the period with your ${r.realTrades} ${sell ? "sales" : "buys"} and the ${r.fired} times Alter would have ${sell ? "sold" : "bought"}: ${r.coincided} matched, ${r.extra} only Alter, ${r.missed} missed. Use the arrow keys to step through them.`;
}
