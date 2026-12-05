// Pure helpers for the Habits place: replay period, client replay, chart geometry.

import { renderCard, replayCard, type PricePoint } from "@alter/core";
import { sizeOf, tradeHbar, withSize } from "@/lib/card-size";
import { sideOf, type CardDraft, type FoundHabit, type ReplayReport, type TradeSide } from "@/lib/types";

export type { PricePoint };

export interface HabitEditValues {
  priceChangePct: number;
  /** The card's size in its own unit: HBAR per buy, or percent of the holding per sale (see lib/card-size). */
  sizeAmount: number;
  minMinutesSinceLastTrade: number;
}

/** The numbers the card will trade with: the draft, with the owner's edit on top. */
export function editedDraft(draft: CardDraft, edit: HabitEditValues | null): CardDraft {
  if (!edit) return draft;
  return {
    ...draft,
    conditions: { ...draft.conditions, priceChangePct: edit.priceChangePct, minMinutesSinceLastTrade: edit.minMinutesSinceLastTrade },
    action: withSize(draft.action, edit.sizeAmount),
  };
}

export function isEdited(draft: CardDraft, edit: HabitEditValues | null): boolean {
  if (!edit) return false;
  return (
    edit.priceChangePct !== draft.conditions.priceChangePct ||
    edit.sizeAmount !== sizeOf(draft.action) ||
    edit.minMinutesSinceLastTrade !== draft.conditions.minMinutesSinceLastTrade
  );
}

/** What the agent would do, in the api's own words (same renderer). */
export function cardSentence(draft: CardDraft, tokenSymbol: string): string {
  return renderCard(draft, tokenSymbol);
}

export interface HabitForm {
  /** "sell": the trigger is a rise and the size a percent of the holding. */
  side: TradeSide;
  trigger: string;
  size: string;
  wait: string;
}

export const formOf = (d: CardDraft): HabitForm => ({
  side: sideOf(d.action),
  trigger: String(Math.abs(d.conditions.priceChangePct)),
  size: String(sizeOf(d.action)),
  wait: String(d.conditions.minMinutesSinceLastTrade),
});

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

/** The three numbers checked as typed; the first problem is the one shown. A sell card's trigger is a rise. */
export function parseHabitForm(f: HabitForm): { ok: true; edit: HabitEditValues } | { ok: false; error: string } {
  const sell = f.side === "sell";
  const move = num(f.trigger);
  const size = num(f.size);
  const wait = num(f.wait);
  const word = sell ? "rise" : "dip";
  if (!Number.isFinite(move) || move <= 0) return { ok: false, error: `The ${word} must be a percent above 0, like 0.5.` };
  if (move > 50) return { ok: false, error: `Alter would almost never ${sell ? "sell" : "buy"} after a ${word} above 50%.` };
  if (sell) {
    if (!Number.isFinite(size) || size < 1 || size > 100) return { ok: false, error: "The share to sell must be a percent of the holding from 1 to 100." };
  } else {
    if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "The size must be an amount of HBAR above 0." };
    if (size > 100_000) return { ok: false, error: "The size can be at most 100,000 HBAR." };
  }
  if (!Number.isInteger(wait) || wait < 0) return { ok: false, error: "The wait must be whole minutes, 0 or more." };
  return { ok: true, edit: { priceChangePct: sell ? move : -move, sizeAmount: size, minMinutesSinceLastTrade: wait } };
}

const ms = (iso: string) => Date.parse(iso);

/** The api's replay period: one window before the first buy to two minutes after the last. */
export function replayPeriod(found: Pick<FoundHabit, "buys" | "draft">): { from: string; to: string } | null {
  if (found.buys.length === 0) return null;
  const times = found.buys.map((b) => ms(b.ts));
  return {
    from: new Date(Math.min(...times) - found.draft.conditions.windowMin * 60_000).toISOString(),
    to: new Date(Math.max(...times) + 120_000).toISOString(),
  };
}

/** Prices to ask for: a day before the first buy (room for any window) to an hour after the last, as the api reads. */
export function priceRange(found: Pick<FoundHabit, "buys">): { from: string; to: string } | null {
  if (found.buys.length === 0) return null;
  const times = found.buys.map((b) => ms(b.ts));
  return {
    from: new Date(Math.min(...times) - 24 * 3_600_000).toISOString(),
    to: new Date(Math.max(...times) + 3_600_000).toISOString(),
  };
}

/** Replay the (edited) card over the habit's period with the same code the api runs. */
export function runReplay(found: FoundHabit, prices: PricePoint[], edit: HabitEditValues | null): ReplayReport | null {
  const period = replayPeriod(found);
  if (!period || prices.length < 2) return null;
  return replayCard(editedDraft(found.draft, edit), prices, found.buys, period);
}

/** True when two replays agree on every count and every fire. */
export function sameReplay(a: ReplayReport | null, b: ReplayReport | null): boolean {
  if (!a || !b) return a === b;
  if (a.fired !== b.fired || a.coincided !== b.coincided || a.extra !== b.extra || a.missed !== b.missed || a.realTrades !== b.realTrades) {
    return false;
  }
  return a.fires.every((f, i) => f.at === b.fires[i]?.at && f.matchedTxId === b.fires[i]?.matchedTxId);
}

// ---------- Chart ----------

export interface ChartMark {
  kind: "buy" | "fire";
  /** 0..1 along the time axis: the moment the drawing reaches it. */
  t: number;
  x: number;
  y: number;
  /** HBAR per token at that moment. */
  price: number;
  at: string;
  /** Buy: matched by a fire. Fire: matched a buy. */
  matched: boolean;
  txId?: string;
  url?: string;
  amountIn?: number;
}

export interface ChartModel {
  width: number;
  height: number;
  /** Step line: a pool price holds until the next swap moves it. */
  path: string;
  marks: ChartMark[];
  /** Pairs of (fire, buy) the replay matched, for the thin link between them. */
  links: { x1: number; y1: number; x2: number; y2: number; t: number }[];
  min: number;
  max: number;
  from: string;
  to: string;
}

const PAD_Y = 18;

/** The price at a moment: the last point at or before it, else the first point. */
export function priceAt(sorted: PricePoint[], t: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ms(sorted[mid]!.at) <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return sorted[Math.max(0, found)]!.price;
}

export function buildChart(
  prices: PricePoint[],
  period: { from: string; to: string },
  buys: FoundHabit["buys"],
  replay: ReplayReport,
  width: number,
  height: number,
): ChartModel | null {
  const sorted = [...prices].sort((a, b) => ms(a.at) - ms(b.at));
  const t0 = ms(period.from);
  const t1 = ms(period.to);
  if (sorted.length === 0 || !(t1 > t0)) return null;

  const inside = sorted.filter((p) => ms(p.at) > t0 && ms(p.at) < t1);
  const steps: { t: number; price: number }[] = [
    { t: t0, price: priceAt(sorted, t0) },
    ...inside.map((p) => ({ t: ms(p.at), price: p.price })),
    { t: t1, price: priceAt(sorted, t1) },
  ];
  let min = Math.min(...steps.map((s) => s.price));
  let max = Math.max(...steps.map((s) => s.price));
  if (max === min) {
    max *= 1.001;
    min *= 0.999;
  }
  const xOf = (t: number) => ((t - t0) / (t1 - t0)) * width;
  const yOf = (p: number) => PAD_Y + (1 - (p - min) / (max - min)) * (height - PAD_Y * 2);
  const r = (n: number) => Math.round(n * 10) / 10;

  let path = `M${r(xOf(steps[0]!.t))} ${r(yOf(steps[0]!.price))}`;
  for (let i = 1; i < steps.length; i++) {
    path += `H${r(xOf(steps[i]!.t))}V${r(yOf(steps[i]!.price))}`;
  }

  const matchedTx = new Set(replay.fires.map((f) => f.matchedTxId).filter(Boolean) as string[]);
  const marks: ChartMark[] = [];
  const buyPos = new Map<string, { x: number; y: number }>();
  for (const b of buys) {
    const t = ms(b.ts);
    if (t < t0 || t > t1) continue;
    const x = xOf(t);
    const price = priceAt(sorted, t);
    const y = yOf(price);
    buyPos.set(b.txId, { x, y });
    marks.push({ kind: "buy", t: (t - t0) / (t1 - t0), x, y, price, at: b.ts, matched: matchedTx.has(b.txId), txId: b.txId, url: b.url, amountIn: tradeHbar(b) });
  }
  const links: ChartModel["links"] = [];
  for (const f of replay.fires) {
    const t = ms(f.at);
    const x = xOf(t);
    const price = priceAt(sorted, t);
    const y = yOf(price);
    marks.push({ kind: "fire", t: (t - t0) / (t1 - t0), x, y, price, at: f.at, matched: Boolean(f.matchedTxId) });
    const buy = f.matchedTxId ? buyPos.get(f.matchedTxId) : undefined;
    if (buy) links.push({ x1: x, y1: y, x2: buy.x, y2: buy.y, t: (Math.max(t, ms(buys.find((b) => b.txId === f.matchedTxId)!.ts)) - t0) / (t1 - t0) });
  }
  marks.sort((a, b) => a.t - b.t);
  return { width, height, path, marks, links, min, max, from: period.from, to: period.to };
}

/** `count` evenly spaced values from min to max, for the y axis. */
export function axisTicks(min: number, max: number, count = 4): number[] {
  if (count < 2) return [min];
  return Array.from({ length: count }, (_, i) => min + ((max - min) * i) / (count - 1));
}

/** "5 Dec · 20:31 to 20:55", or both dates when the range crosses midnight. */
export function rangeWords(from: string, to: string): string {
  return shortDate(from) === shortDate(to)
    ? `${shortDate(from)} · ${clockTime(from)} to ${clockTime(to)}`
    : `${shortDate(from)} ${clockTime(from)} to ${shortDate(to)} ${clockTime(to)}`;
}

/**
 * Why the replay skipped your buys: "wait" when most missed buys came while the card was still waiting after a fire,
 * "dip" when most came without a big enough drop. Null when nothing was missed.
 */
export function missReason(
  replay: Pick<ReplayReport, "fires">,
  buys: { ts: string; txId: string }[],
  waitMin: number,
): { cause: "wait" | "dip"; wait: number; dip: number } | null {
  const matched = new Set(replay.fires.map((f) => f.matchedTxId).filter(Boolean));
  const fires = replay.fires.map((f) => ms(f.at)).sort((a, b) => a - b);
  let wait = 0;
  let dip = 0;
  for (const b of buys) {
    if (matched.has(b.txId)) continue;
    const t = ms(b.ts);
    let last = -Infinity;
    for (const f of fires) {
      if (f > t) break;
      last = f;
    }
    if (t - last < waitMin * 60_000) wait++;
    else dip++;
  }
  if (wait + dip === 0) return null;
  return { cause: wait >= dip ? "wait" : "dip", wait, dip };
}

/** "0.01755" for small prices, "1.234" for large: enough digits to tell the steps apart. */
export function formatPrice(p: number): string {
  if (p >= 100) return p.toFixed(1);
  if (p >= 1) return p.toFixed(3);
  const digits = Math.max(2, -Math.floor(Math.log10(p)) + 2);
  return p.toFixed(Math.min(digits, 10));
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export type Confidence = "High" | "Medium" | "Low";

/** How sure the habit is: share of your buys the replay matched, else how much evidence there is. Never money. */
export function habitConfidence(found: Pick<FoundHabit, "replay" | "evidence">): Confidence {
  const r = found.replay;
  if (r && r.realTrades > 0) {
    const share = r.coincided / r.realTrades;
    return share >= 0.7 ? "High" : share >= 0.4 ? "Medium" : "Low";
  }
  const n = found.evidence.length;
  return n >= 10 ? "High" : n >= 5 ? "Medium" : "Low";
}
