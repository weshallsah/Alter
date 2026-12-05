import type { Range } from "./types";

/** Round axis ticks from 0 to at least `max`: 0, 1, 2 or 0, 5, 10 and so on. */
export function niceTicks(max: number, count = 3, integer = false): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const found = (integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const step = integer ? Math.max(1, Math.ceil(found)) : found;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** Ticks spanning [min, max] for a line that does not start at zero (prices). */
export function spanTicks(min: number, max: number, count = 3): number[] {
  // A line flatter than 0.1% gets a 0.1% band around its middle, so tick labels stay distinct.
  const band = Math.abs(max) * 1e-3 || 1e-6;
  if (!(max - min >= band * 0.999)) {
    const mid = (min + max) / 2;
    return spanTicks(mid - band / 2, mid + band / 2, count);
  }
  const raw = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dayTimeFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Axis label for a bucket start. */
export const axisLabel = (ms: number, range: Range) => (range === "7d" ? dayFmt.format(ms) : timeFmt.format(ms));

/** A bucket's span in words, for tooltips: "11:20" or "Tue 14:00 to 16:00". */
export function bucketLabel(ms: number, bucketMs: number, range: Range): string {
  if (range === "1h") return timeFmt.format(ms);
  const start = range === "7d" ? dayTimeFmt.format(ms) : timeFmt.format(ms);
  return `${start} to ${timeFmt.format(ms + bucketMs)}`;
}

/** Bucket indexes that get an x-axis label: on round local times, spaced to fit. */
export function axisTicks(from: number, bucketMs: number, n: number, range: Range, width: number): number[] {
  const every = range === "1h" ? 15 * 60_000 : range === "24h" ? 6 * 3_600_000 : 86_400_000;
  const maxLabels = Math.max(2, Math.floor(width / 64));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = from + i * bucketMs;
    const local = t - new Date(t).getTimezoneOffset() * 60_000;
    if (local % every === 0) out.push(i);
  }
  const stride = Math.ceil(out.length / maxLabels);
  return out.filter((_, k) => k % stride === 0);
}

/** "8 s", "4 min", "3 h", "2 d": how long ago, short. */
export function ago(ms: number): { value: number; unit: string } {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return { value: s, unit: "s" };
  if (s < 3600) return { value: Math.floor(s / 60), unit: "min" };
  if (s < 86_400) return { value: Math.floor(s / 3600), unit: "h" };
  return { value: Math.floor(s / 86_400), unit: "d" };
}

export const agoText = (ms: number) => {
  const { value, unit } = ago(ms);
  return unit === "s" && value < 5 ? "just now" : `${value} ${unit} ago`;
};

/** HBAR amounts as people read them: 1.5, 0.25, 12.89. */
export function hbar(n: number): string {
  const abs = Math.abs(n);
  const digits = abs === 0 ? 0 : abs < 0.01 ? 4 : abs < 100 ? 2 : 0;
  return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** A token price in HBAR with enough significant digits to see small moves. */
export function price(n: number): string {
  if (n === 0) return "0";
  const digits = Math.max(2, 3 - Math.floor(Math.log10(Math.abs(n))));
  return n.toLocaleString(undefined, { maximumFractionDigits: Math.min(digits, 8), minimumFractionDigits: Math.min(digits, 8) > 2 ? 2 : 0 });
}

export const count = (n: number) => n.toLocaleString();

/** Linear interpolation of a series at time t (null outside it). */
export function valueAt(points: { t: number; v: number }[], t: number): number | null {
  if (points.length === 0 || t < points[0]!.t || t > points[points.length - 1]!.t) return null;
  let i = points.findIndex((p) => p.t >= t);
  if (i <= 0) return points[0]!.v;
  const a = points[i - 1]!;
  const b = points[i]!;
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
}
