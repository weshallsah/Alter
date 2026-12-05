"use client";

import { animate, AnimatePresence, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FoundHabit, ReplayReport } from "@/lib/types";
import { buildChart, clockTime, countsAt, formatPrice, shortDate, type ChartMark, type PricePoint } from "./model";

const LINE_H = 200;
const LANE = 22;
const GUTTER = 52;
const DRAW_S = 2.2;

export interface Counts {
  matched: number;
  extra: number;
  missed: number;
}

/** The real price line, your buys on it and the card's fires in their lane, drawn in time order; `onCounts` follows the drawing. */
export function ReplayChart({
  prices,
  period,
  buys,
  replay,
  tokenSymbol,
  onCounts,
}: {
  prices: PricePoint[];
  period: { from: string; to: string };
  buys: FoundHabit["buys"];
  replay: ReplayReport;
  tokenSymbol: string;
  onCounts: (c: Counts) => void;
}) {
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
  const model = useMemo(() => (plotW > 0 ? buildChart(prices, period, buys, replay, plotW, LINE_H) : null), [prices, period, buys, replay, plotW]);

  const reduce = useReducedMotion();
  const progress = useMotionValue(0);
  const drawn = useRef(false);
  const [drawing, setDrawing] = useState(false);

  // Draw once, the first time the chart has a size; later replays (edits) swap the fires in place.
  useEffect(() => {
    if (!model || drawn.current) return;
    drawn.current = true;
    if (reduce) {
      progress.set(1);
      return;
    }
    setDrawing(true);
    const a = animate(progress, 1, { duration: DRAW_S, ease: [0.45, 0, 0.55, 1], onComplete: () => setDrawing(false) });
    return () => a.stop();
  }, [model, reduce, progress]);

  const marksRef = useRef<ChartMark[]>([]);
  marksRef.current = model?.marks ?? [];
  const report = useRef(onCounts);
  report.current = onCounts;
  useMotionValueEvent(progress, "change", (p) => report.current(countsAt(marksRef.current, p)));
  useEffect(() => report.current(countsAt(model?.marks ?? [], progress.get())), [model, progress]);

  const headX = useTransform(progress, (p) => GUTTER + p * plotW);
  const total = LINE_H + LANE * 2 + 10;

  return (
    <figure className="m-0">
      <div ref={box} className="relative w-full" style={{ height: total + 22 }}>
        {model ? (
          <svg width={width} height={total + 22} viewBox={`0 0 ${width} ${total + 22}`} role="img" aria-label={chartLabel(replay, tokenSymbol)} className="block overflow-visible">
            <defs>
              <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--cyan-soft)" stopOpacity={1} />
                <stop offset="100%" stopColor="var(--cyan-soft)" stopOpacity={0} />
              </linearGradient>
              <clipPath id={clipId}>
                <motion.rect x={0} y={-10} width={plotW} height={total + 20} style={{ scaleX: progress, transformBox: "fill-box", transformOrigin: "0 0" }} />
              </clipPath>
            </defs>

            <text x={0} y={14} className="fill-sub text-[12px]">{formatPrice(model.max)}</text>
            <text x={0} y={LINE_H - 6} className="fill-sub text-[12px]">{formatPrice(model.min)}</text>
            <text x={0} y={LINE_H + LANE - 7} className="fill-sub text-[13px]">Alter</text>
            <text x={0} y={LINE_H + LANE * 2 - 7} className="fill-sub text-[13px]">You</text>

            <g transform={`translate(${GUTTER} 0)`}>
              <line x1={0} x2={plotW} y1={LINE_H + LANE - 11} y2={LINE_H + LANE - 11} className="stroke-line" strokeWidth={1} />
              <line x1={0} x2={plotW} y1={LINE_H + LANE * 2 - 11} y2={LINE_H + LANE * 2 - 11} className="stroke-line" strokeWidth={1} />

              <g clipPath={`url(#${clipId})`}>
                <path d={`${model.path}V${LINE_H}H0Z`} fill={`url(#${fillId})`} />
                <path d={model.path} fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" />
              </g>

              <AnimatePresence initial={false}>
                {model.marks.map((m) => (
                  <Mark key={`${m.kind}-${m.at}-${m.txId ?? ""}`} m={m} progress={progress} />
                ))}
              </AnimatePresence>
            </g>

            {drawing ? <motion.line style={{ x: headX }} x1={0} x2={0} y1={0} y2={total} className="stroke-purple" strokeWidth={1} strokeOpacity={0.5} /> : null}

            <text x={GUTTER} y={total + 18} className="fill-sub text-[12px]">{axisTime(model.from, model.to, "from")}</text>
            <text x={width} y={total + 18} textAnchor="end" className="fill-sub text-[12px]">{axisTime(model.from, model.to, "to")}</text>
          </svg>
        ) : null}
      </div>
      <figcaption className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px] leading-[18px] text-sub">
        <Legend shape="price" label={`${tokenSymbol} price in HBAR`} />
        <Legend shape="fire" label="Alter would have bought" />
        <Legend shape="fire-extra" label="Only Alter would have bought" />
        <Legend shape="buy" label="Your buy" />
        <Legend shape="buy-missed" label="Missed buy" />
      </figcaption>
    </figure>
  );
}

function Mark({ m, progress }: { m: ChartMark; progress: MotionValue<number> }) {
  const shown = useTransform(progress, [Math.max(0, m.t - 0.004), m.t + 0.01], [0, 1]);
  const scale = useTransform(shown, [0, 1], [0.6, 1]);
  const exit = { opacity: 0, transition: { duration: 0.15 } };
  const enter = { opacity: 0 };

  if (m.kind === "fire") {
    const y = LINE_H + LANE - 11;
    return (
      <motion.g initial={enter} animate={{ opacity: 1 }} exit={exit}>
        <motion.rect
          x={m.x - 1.5}
          y={y - 7}
          width={3}
          height={14}
          rx={1.5}
          style={{ opacity: shown, scaleY: scale, transformBox: "fill-box", transformOrigin: "center" }}
          className={m.matched ? "fill-purple" : "fill-pink"}
        />
      </motion.g>
    );
  }
  const laneY = LINE_H + LANE * 2 - 11;
  return (
    <motion.g initial={enter} animate={{ opacity: 1 }} exit={exit}>
      <motion.circle cx={m.x} cy={m.y} r={4} style={{ opacity: shown }} className={m.matched ? "fill-ink stroke-tile" : "fill-tile stroke-ink"} strokeWidth={m.matched ? 2 : 1.6} />
      <motion.circle
        cx={m.x}
        cy={laneY}
        r={3.6}
        style={{ opacity: shown, scale, transformBox: "fill-box", transformOrigin: "center" }}
        className={m.matched ? "fill-ink" : "fill-tile stroke-ink"}
        strokeWidth={m.matched ? 0 : 1.4}
      />
    </motion.g>
  );
}

function Legend({ shape, label }: { shape: "price" | "fire" | "fire-extra" | "buy" | "buy-missed"; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
        {shape === "price" ? <circle cx={5} cy={6} r={4} fill="var(--cyan)" /> : null}
        {shape === "fire" ? <rect x={3.5} y={0} width={3} height={12} rx={1.5} className="fill-purple" /> : null}
        {shape === "fire-extra" ? <rect x={3.5} y={0} width={3} height={12} rx={1.5} className="fill-pink" /> : null}
        {shape === "buy" ? <circle cx={5} cy={6} r={4} className="fill-ink" /> : null}
        {shape === "buy-missed" ? <circle cx={5} cy={6} r={3.4} className="fill-none stroke-ink" strokeWidth={1.4} /> : null}
      </svg>
      {label}
    </span>
  );
}

function axisTime(from: string, to: string, end: "from" | "to"): string {
  const sameDay = shortDate(from) === shortDate(to);
  const iso = end === "from" ? from : to;
  return sameDay && end === "to" ? clockTime(iso) : `${shortDate(iso)}, ${clockTime(iso)}`;
}

function chartLabel(r: ReplayReport, symbol: string): string {
  return `${symbol} price over the period with your ${r.realTrades} buys and the ${r.fired} times Alter would have bought: ${r.coincided} matched, ${r.extra} extra, ${r.missed} missed.`;
}
