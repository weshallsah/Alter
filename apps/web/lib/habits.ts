// Pure helpers for the Habits panel: the lines it shows and the checks it makes before calling the API.

import { sizeOf } from "./card-size";
import { isSell, type CardConditions, type CardDraft, type EvidenceTrade, type ReplayReport } from "./types";

const plural = (n: number, one: string, many: string = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * An account offered under "Try a sample" when an account has nothing to learn from. Set NEXT_PUBLIC_SAMPLE_ACCOUNT to the
 * demo vault owner whose seeded trades the api should read; the placeholder falls back to whatever the api serves.
 */
export const SAMPLE_ACCOUNT = (process.env.NEXT_PUBLIC_SAMPLE_ACCOUNT || "0x00000000000000000000000000000000005a0c01").toLowerCase();

/** "1 habit found", "2 habits found", "0 habits found in 14 trades". */
export function habitsHeading(habitCount: number, tradeCount: number): string {
  if (habitCount === 0) return `0 habits found in ${plural(tradeCount, "trade")}`;
  return `${plural(habitCount, "habit")} found`;
}

/** The replay result as plain counts. No profit or loss: the report has none. */
export function replaySummary(r: Pick<ReplayReport, "fired" | "coincided" | "extra" | "missed" | "toleranceMin">): string {
  return (
    `Replayed over the same period: would have fired ${plural(r.fired, "time")}; ` +
    `${r.coincided} were followed by one of your real trades within ${Number(r.toleranceMin.toFixed(1))} min, ` +
    `${r.extra} extra, ${r.missed} of your trades missed.`
  );
}

/** One line of the side-by-side: what the card would have done, and what the owner did. */
export interface TimelineRow {
  /** When the card would have fired, if it would have. */
  fireAt: string | null;
  /** The owner's real buy, if there was one and it is in the list given. */
  buy: (EvidenceTrade & { evidence?: boolean }) | null;
  kind: "both" | "card only" | "you only";
  /** For sorting and display: the earlier of the two times. */
  at: string;
}

/** Pair each replayed fire with the real buy it matched; fires and buys without a partner get their own row. Oldest first. */
export function replayTimeline(fires: ReplayReport["fires"], buys: (EvidenceTrade & { evidence?: boolean })[]): TimelineRow[] {
  const byTx = new Map(buys.map((b) => [b.txId, b]));
  const used = new Set<string>();
  const rows: TimelineRow[] = fires.map((f) => {
    const buy = f.matchedTxId ? (byTx.get(f.matchedTxId) ?? null) : null;
    if (buy) used.add(buy.txId);
    // The replay says whether a fire matched; the matched buy itself may be missing from `buys` (then `buy` is null).
    return { fireAt: f.at, buy, kind: f.matchedTxId ? "both" : "card only", at: buy && buy.ts < f.at ? buy.ts : f.at };
  });
  for (const b of buys) if (!used.has(b.txId)) rows.push({ fireAt: null, buy: b, kind: "you only", at: b.ts });
  return rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** An account address in the form the API accepts: 0x and 40 hex digits. */
export function isAccountId(text: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(text.trim());
}

/** "/habits" for the owner's own account, or with the account to look at. */
export function habitsPath(target: { account: string } | null): string {
  if (!target) return "/habits";
  return `/habits?account=${encodeURIComponent(target.account.trim())}`;
}

/** The numbers of a draft card the owner may change before arming, as typed text. */
export interface EditForm {
  priceChangePct: string;
  windowMin: string;
  minMinutesSinceLastTrade: string;
  maxExposurePct: string;
  sizeAmount: string;
}

export type HabitEdit = Partial<CardConditions> & { sizeAmount?: number };

export function editFormOf(draft: Pick<CardDraft, "conditions" | "action">): EditForm {
  const c = draft.conditions;
  return {
    priceChangePct: String(c.priceChangePct),
    windowMin: String(c.windowMin),
    minMinutesSinceLastTrade: String(c.minMinutesSinceLastTrade),
    maxExposurePct: String(c.maxExposurePct),
    sizeAmount: String(sizeOf(draft.action)),
  };
}

const num = (text: string) => (text.trim() === "" ? NaN : Number(text));

/**
 * Check the typed numbers and return only the ones that differ from the draft.
 * The API checks them again; this gives the owner the reason before a request is sent.
 */
export function parseEdit(
  form: EditForm,
  draft: Pick<CardDraft, "conditions" | "action">,
): { ok: true; edit: HabitEdit } | { ok: false; error: string } {
  const trigger = num(form.priceChangePct);
  const windowMin = num(form.windowMin);
  const wait = num(form.minMinutesSinceLastTrade);
  const exposure = num(form.maxExposurePct);
  const size = num(form.sizeAmount);

  const sell = isSell(draft.action);
  if (!Number.isFinite(trigger) || (sell ? trigger <= 0 : trigger >= 0)) {
    return { ok: false, error: sell ? "Trigger must be a positive percent, for example 1.5." : "Trigger must be a negative percent, for example -1.5." };
  }
  if (!Number.isInteger(windowMin) || windowMin < 1 || windowMin > 1440) {
    return { ok: false, error: "Window must be a whole number of minutes from 1 to 1440." };
  }
  if (!Number.isInteger(wait) || wait < 0) return { ok: false, error: "Wait must be a whole number of minutes, 0 or more." };
  if (!Number.isFinite(exposure) || exposure < 0 || exposure > 100) return { ok: false, error: "Max exposure must be from 0 to 100 percent." };
  if (!Number.isFinite(size) || size <= 0 || (sell && size > 100)) {
    return { ok: false, error: sell ? "Size must be a percent of the holding from 1 to 100." : "Size must be an amount of ETH greater than 0." };
  }

  const c = draft.conditions;
  const edit: HabitEdit = {};
  if (trigger !== c.priceChangePct) edit.priceChangePct = trigger;
  if (windowMin !== c.windowMin) edit.windowMin = windowMin;
  if (wait !== c.minMinutesSinceLastTrade) edit.minMinutesSinceLastTrade = wait;
  if (exposure !== c.maxExposurePct) edit.maxExposurePct = exposure;
  if (size !== sizeOf(draft.action)) edit.sizeAmount = size;
  return { ok: true, edit };
}

// ---------- Wording of durations, periods and the replay bar ----------

/** A length of time in the unit that fits: minutes below 2 hours, hours below 2 days, days after that. */
export function durationParts(minutes: number): { value: number; unit: string } {
  const m = Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
  const round = (n: number) => (n < 10 ? Number(n.toFixed(1)) : Math.round(n));
  if (m < 120) {
    const value = round(m);
    return { value, unit: value === 1 ? "minute" : "minutes" };
  }
  if (m < 2880) {
    const value = round(m / 60);
    return { value, unit: value === 1 ? "hour" : "hours" };
  }
  const value = round(m / 1440);
  return { value, unit: value === 1 ? "day" : "days" };
}

/** "21 minutes", "3.5 hours", "12 days". */
export function durationWords(minutes: number): string {
  const { value, unit } = durationParts(minutes);
  return `${value} ${unit}`;
}

/** "13 buys over 21 minutes". `periodDays` is the habit's own figure, in days. */
export function buysOverPeriod(count: number, periodDays: number): string {
  return `${plural(count, "buy")} over ${durationWords(periodDays * 1440)}`;
}

/** The first and last moment of a set of trades, or null when there are none. */
export function tradeSpan(trades: { ts: string }[]): { from: string; to: string } | null {
  if (trades.length === 0) return null;
  let from = trades[0]!.ts;
  let to = from;
  for (const t of trades) {
    if (t.ts < from) from = t.ts;
    if (t.ts > to) to = t.ts;
  }
  return { from, to };
}

/**
 * A period in plain words. Within one day: "4 Dec 2026, 21:34 to 21:57 (23 minutes)".
 * Across days: "12 Apr 2026 to 5 May 2026 (23 days)". `timeZone` is for tests; the browser's zone is the default.
 */
export function periodWords(fromIso: string, toIso: string, timeZone?: string): string {
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });
  const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  const length = durationWords((to.getTime() - from.getTime()) / 60_000);
  if (date(from) !== date(to)) return `${date(from)} to ${date(to)} (${length})`;
  if (time(from) === time(to)) return `${date(from)}, ${time(from)}`;
  return `${date(from)}, ${time(from)} to ${time(to)} (${length})`;
}

/** The owner's real buys split into the ones the card matched and the ones it missed, as shares of a bar. */
export function replayBar(r: Pick<ReplayReport, "coincided" | "missed">): { total: number; matchedPct: number; missedPct: number; label: string } {
  const total = r.coincided + r.missed;
  if (total === 0) return { total, matchedPct: 0, missedPct: 0, label: "You made no buys of this stock in the period." };
  const matchedPct = Math.round((r.coincided / total) * 100);
  return {
    total,
    matchedPct,
    missedPct: 100 - matchedPct,
    label: `${r.coincided} of your ${plural(total, "buy")} matched, ${r.missed} missed.`,
  };
}
