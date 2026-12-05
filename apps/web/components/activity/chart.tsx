"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cx } from "@/lib/cx";
import { useHover, useSetHover } from "./hover";
import { axisLabel, axisTicks, bucketLabel } from "./scale";
import type { Frame, Range } from "./types";

export interface Geometry {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Width of one bucket. */
  band: number;
  /** Centre x of bucket i. */
  x: (i: number) => number;
  /** x of a moment in time. */
  xt: (t: number) => number;
  /** y of a value on the chart's scale. */
  y: (v: number) => number;
}

export interface TipRow {
  /** CSS colour of the series key. */
  key?: string;
  /** "line" for a line series, "dot" for markers; bars and areas use a short stroke too. */
  label: string;
  value: string;
}

export interface Tip {
  title: string;
  rows: TipRow[];
  note?: string;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * A time chart on the shared buckets: hairline grid, quiet axes, a crosshair synced with every other
 * chart in the grid, a tooltip in the chart under the pointer, and the same readout from the keyboard.
 */
export function TimeChart({
  frame,
  range,
  height,
  yTicks,
  yFormat = (v) => String(v),
  yDomain,
  compact = false,
  label,
  tip,
  children,
  className,
}: {
  frame: Frame;
  range: Range;
  height: number;
  /** Gridlines and the y scale; the scale runs from the first to the last tick unless `yDomain` is given. */
  yTicks: number[];
  yFormat?: (v: number) => string;
  yDomain?: [number, number];
  /** A sparkline: no axes, no grid. */
  compact?: boolean;
  /** What the chart shows, for screen readers. */
  label: string;
  tip: (index: number) => Tip | null;
  children: (g: Geometry) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const [ref, width] = useWidth<HTMLDivElement>();
  const setHover = useSetHover();
  const span = frame.n * frame.bucketMs;

  const longest = compact ? 0 : Math.max(...yTicks.map((t) => yFormat(t).length));
  const left = compact ? 0 : Math.max(22, longest * 6.6 + 10);
  const right = compact ? 0 : 4;
  const top = compact ? 2 : 8;
  const bottom = compact ? 2 : 24;
  const plotW = Math.max(1, width - left - right);
  const plotH = Math.max(1, height - top - bottom);
  const [lo, hi] = yDomain ?? [yTicks[0] ?? 0, yTicks[yTicks.length - 1] ?? 1];
  const band = plotW / frame.n;
  const g: Geometry = {
    width,
    height,
    left,
    right,
    top,
    bottom,
    band,
    x: (i) => left + (i + 0.5) * band,
    xt: (t) => left + ((t - frame.from) / span) * plotW,
    y: (v) => top + plotH - ((v - lo) / (hi - lo || 1)) * plotH,
  };

  const indexAt = (clientX: number, el: HTMLElement) => {
    const px = clientX - el.getBoundingClientRect().left - left;
    return Math.min(frame.n - 1, Math.max(0, Math.floor(px / band)));
  };
  const at = (i: number) => frame.from + i * frame.bucketMs;

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => setHover({ at: at(indexAt(e.clientX, e.currentTarget)), source: id });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, current: number | null) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -frame.n : e.key === "End" ? frame.n : 0;
    if (!step) return;
    e.preventDefault();
    const base = current ?? frame.n - 1;
    setHover({ at: at(Math.min(frame.n - 1, Math.max(0, base + step))), source: id });
  };

  const xLabels = compact || width === 0 ? [] : axisTicks(frame.from, frame.bucketMs, frame.n, range, plotW);

  return (
    <div ref={ref} className={cx("relative select-none", className)} style={{ height }}>
      {width > 0 ? (
        <>
          <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
            {!compact
              ? yTicks.map((t) => (
                  <g key={t}>
                    <line x1={left} x2={width - right} y1={g.y(t)} y2={g.y(t)} stroke="var(--viz-grid)" strokeWidth={1} shapeRendering="crispEdges" />
                    <text x={left - 8} y={g.y(t)} dy="0.32em" textAnchor="end" className="fill-[var(--viz-axis)] text-[11px] tabular-nums">
                      {yFormat(t)}
                    </text>
                  </g>
                ))
              : null}
            {children(g)}
            {xLabels.map((i) => (
              <text key={i} x={left + i * band} y={height - 6} textAnchor="middle" className="fill-[var(--viz-axis)] text-[11px] tabular-nums">
                {axisLabel(at(i), range)}
              </text>
            ))}
          </svg>
          <Crosshair
            id={id}
            frame={frame}
            range={range}
            g={g}
            tip={tip}
            label={label}
            onPointerMove={onPointerMove}
            onLeave={() => setHover(null)}
            onKeyDown={onKeyDown}
          />
        </>
      ) : null}
    </div>
  );
}

/** Only this layer re-renders as the pointer moves; the chart's marks stay put. */
function Crosshair({
  id,
  frame,
  range,
  g,
  tip,
  label,
  onPointerMove,
  onLeave,
  onKeyDown,
}: {
  id: string;
  frame: Frame;
  range: Range;
  g: Geometry;
  tip: (index: number) => Tip | null;
  label: string;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onLeave: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>, current: number | null) => void;
}) {
  const hover = useHover();
  const index = hover ? Math.round((hover.at - frame.from) / frame.bucketMs) : null;
  const inside = index !== null && index >= 0 && index < frame.n;
  const mine = inside && hover?.source === id;
  const content = mine ? tip(index!) : null;
  const x = inside ? g.x(index!) : 0;
  const flip = x > g.width * 0.6;
  const title = inside ? bucketLabel(frame.from + index! * frame.bucketMs, frame.bucketMs, range) : "";

  return (
    <div
      className="absolute inset-0 touch-pan-y outline-none focus-visible:rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)]"
      tabIndex={0}
      role="img"
      aria-label={`${label}. Use the left and right arrow keys to read each point.`}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerMove}
      onPointerLeave={onLeave}
      onBlur={onLeave}
      onKeyDown={(e) => onKeyDown(e, mine ? index : null)}
    >
      {inside ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute w-px bg-[var(--viz-muted-hi)]"
          style={{ left: 0, top: g.top, height: g.height - g.top - g.bottom, transform: `translateX(${Math.round(x)}px)` }}
        />
      ) : null}
      {content ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-0 z-10 min-w-[148px] rounded-[12px] bg-tray px-3 py-2.5 shadow-lift"
          style={{ left: 0, transform: `translateX(${Math.round(flip ? x - 12 : x + 12)}px) translateX(${flip ? "-100%" : "0"})` }}
        >
          <p className="text-[12px] leading-4 text-grey">{content.title || title}</p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {content.rows.map((r) => (
              <li key={r.label} className="flex items-center gap-2 text-[13px] leading-[18px]">
                {r.key ? <span className="h-[2px] w-2.5 flex-none rounded-full" style={{ background: r.key }} /> : null}
                <span className="font-medium text-ink tabular-nums">{r.value}</span>
                <span className="text-sub">{r.label}</span>
              </li>
            ))}
          </ul>
          {content.note ? <p className="mt-1.5 max-w-[220px] text-[12px] leading-4 text-grey">{content.note}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** A column with a 4px rounded data end and a square foot on the baseline. */
export function columnPath(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Stacked columns: one segment per series, a 2px surface gap between them, the top segment rounded. */
export function StackedColumns({
  g,
  values,
  colors,
}: {
  g: Geometry;
  values: number[][];
  colors: string[];
}) {
  const w = Math.max(2, Math.min(24, g.band - 2));
  return (
    <g>
      {values.map((stack, i) => {
        const x = g.x(i) - w / 2;
        let base = g.y(0);
        const last = stack.reduce((k, v, j) => (v > 0 ? j : k), -1);
        return stack.map((v, j) => {
          if (v <= 0) return null;
          const segH = g.y(0) - g.y(v);
          const top = base - segH;
          const d = j === last ? columnPath(x, top, w, segH, Math.min(4, w / 2)) : `M${x},${Math.min(top + 2, base - 1)}H${x + w}V${base}H${x}Z`;
          base = top;
          return <path key={`${i}-${j}`} d={d} fill={colors[j]} />;
        });
      })}
    </g>
  );
}

/** Single-series columns; `accent` picks out one index (the bucket holding now). */
export function Columns({
  g,
  values,
  color,
  accent,
  accentColor,
  minH = 0,
}: {
  g: Geometry;
  values: number[];
  color: string;
  accent?: number;
  accentColor?: string;
  /** Draw at least this tall for non-zero values, so one event still shows. */
  minH?: number;
}) {
  const w = Math.max(1.5, Math.min(24, g.band - 2));
  return (
    <g>
      {values.map((v, i) => {
        if (v <= 0) return null;
        const h = Math.max(minH, g.y(0) - g.y(v));
        return <path key={i} d={columnPath(g.x(i) - w / 2, g.y(0) - h, w, h, Math.min(4, w / 2))} fill={i === accent ? accentColor : color} />;
      })}
    </g>
  );
}
