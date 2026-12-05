"use client";

import { useId } from "react";
import { cx } from "@/lib/cx";

/** A cyan line with a light cyan area fading down, and labels under it. */
export function AreaChart({ values, labels, height = 150, flat }: { values: number[]; labels: string[]; height?: number; flat?: boolean }) {
  const id = `area${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const W = 600;
  const H = 100;
  const pad = 6;
  const n = values.length;
  // Headroom above and below, and at least 4% of the value as range, so small moves read as small.
  const raw = Math.max(...values) - Math.min(...values);
  const span = Math.max(raw, Math.abs(Math.max(...values)) * 0.04) || 1;
  const mid = (Math.max(...values) + Math.min(...values)) / 2;
  const lo = mid - span * 0.8;
  const hi = mid + span * 0.6;
  const pts = values.map((v, i) => [n === 1 ? 0 : (i / (n - 1)) * W, flat || raw === 0 ? H * 0.55 : pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad)] as const);
  const line = smooth(n === 1 ? [pts[0]!, [W, pts[0]![1]] as const] : pts);
  const area = `${line} L ${W} ${H} L 0 ${H} Z`;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--cyan-soft)" stopOpacity="1" />
            <stop offset="1" stopColor="var(--cyan-soft)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="var(--cyan)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="mt-3 flex justify-between text-[13px] leading-4 text-sub tabular-nums">
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/** A soft curve through the points (Catmull-Rom as cubic Béziers), clamped so it never overshoots far. */
function smooth(p: readonly (readonly [number, number])[]): string {
  if (p.length < 3) return p.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
  let d = `M ${p[0]![0]} ${p[0]![1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] ?? p[i]!;
    const p1 = p[i]!;
    const p2 = p[i + 1]!;
    const p3 = p[i + 2] ?? p2;
    const t = 0.18;
    d += ` C ${p1[0] + (p2[0] - p0[0]) * t} ${p1[1] + (p2[1] - p0[1]) * t}, ${p2[0] - (p3[0] - p1[0]) * t} ${p2[1] - (p3[1] - p1[1]) * t}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

/** Small rounded bars; the last one saturated, the rest at a 30% tint. */
export function MiniBars({ values, color = "var(--cyan)", height = 72, labels }: { values: number[]; color?: string; height?: number; labels?: [string, string] }) {
  const max = Math.max(...values, 0);
  return (
    <div>
      <div className="flex items-end gap-1.5" style={{ height }} aria-hidden="true">
        {values.map((v, i) => {
          const last = i === values.length - 1;
          const h = max > 0 ? Math.max(8, (v / max) * height) : 8;
          return <span key={i} className="flex-1 rounded-[6px]" style={{ height: h, background: color, opacity: last ? 1 : 0.3 }} />;
        })}
      </div>
      {labels ? (
        <div className="mt-2 flex justify-between text-[13px] leading-4 text-sub tabular-nums">
          <span>{labels[0]}</span>
          <span>{labels[1]}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Progress as thin vertical stripes, filled against a 30% tint. */
export function Stripes({ value, count = 40, color = "var(--pink)", height = 56 }: { value: number; count?: number; color?: string; height?: number }) {
  const filled = Math.round(Math.min(1, Math.max(0, value)) * count);
  return (
    <div className="flex items-stretch justify-between gap-[3px]" style={{ height }} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="w-[4px] flex-none rounded-full" style={{ background: color, opacity: i < filled ? 1 : 0.3 }} />
      ))}
    </div>
  );
}

export interface Stack {
  label: string;
  parts: { value: number; color: string }[];
}

/** Stacked rounded bars with gaps between segments, an axis on the left. */
export function StackedBars({ stacks, height = 160, className }: { stacks: Stack[]; height?: number; className?: string }) {
  const totals = stacks.map((s) => s.parts.reduce((a, p) => a + p.value, 0));
  const top = Math.max(2, ...totals);
  const gap = 3;
  return (
    <div className={cx("flex gap-3", className)}>
      <div className="flex flex-col justify-between pb-6 text-right text-[13px] leading-4 text-sub tabular-nums" style={{ height: height + 24 }} aria-hidden="true">
        <span>{top}</span>
        <span>{Math.round(top / 2)}</span>
        <span>0</span>
      </div>
      <div className="flex min-w-0 flex-1 items-end justify-between gap-1.5">
        {stacks.map((s, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <div className="flex w-full max-w-[28px] flex-col-reverse" style={{ height, gap: 0 }} aria-hidden="true">
              {totals[i] === 0 ? <span className="w-full rounded-[6px] bg-tile-hi" style={{ height: 6 }} /> : null}
              {s.parts
                .filter((p) => p.value > 0)
                .map((p, k) => (
                  <span key={k} className="w-full rounded-[6px]" style={{ height: Math.max(6, (p.value / top) * height - gap), background: p.color, marginTop: gap }} />
                ))}
            </div>
            <span className="h-4 text-[12px] leading-4 whitespace-nowrap text-sub tabular-nums">{s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
