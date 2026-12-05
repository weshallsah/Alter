import { canonicalJson } from "./canonical.js";
import { formatAmount } from "./evaluate.js";
import { priceChangePct } from "./match.js";
import { BASE_TOKEN, CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema, HabitSchema, type CardInput, type Habit, type PricePoint, type Trade } from "./schemas.js";

const MS_PER_MIN = 60_000;
const MIN_PER_DAY = 1440;
/** Sells that must be matched to buys before a take-profit figure is reported. */
const MIN_MATCHED_SELLS = 3;
/** Absorbs float noise when a move sits exactly on a threshold. */
const EPS = 1e-9;

const round = (n: number, digits: number) => Number(n.toFixed(digits));
const iso = (ms: number) => new Date(ms).toISOString();

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ---------- The price window (shared with replay) ----------

/** A price with its time in milliseconds. */
export interface TimedPrice {
  t: number;
  price: number;
}

/** A price series parsed once and put in time order (equal times: lower price first, so the order is fixed). */
export function sortPrices(series: PricePoint[]): TimedPrice[] {
  return series.map((p) => ({ t: Date.parse(p.at), price: p.price })).sort((a, b) => a.t - b.t || a.price - b.price);
}

/** First index whose time is >= x (or > x when `after` is set). */
function bound(sorted: TimedPrice[], x: number, after = false): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const t = sorted[mid]!.t;
    if (t < x || (after && t === x)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `windowPrices` on a series already sorted by `sortPrices`. */
export function windowOfSorted(sorted: TimedPrice[], atMs: number, windowMin: number, inclusive = true): PricePoint[] {
  const from = atMs - windowMin * MS_PER_MIN;
  const lo = bound(sorted, from);
  const hi = bound(sorted, atMs, inclusive);
  const out: PricePoint[] = [];
  const before = sorted[lo - 1];
  const startsOnPoint = lo < hi && sorted[lo]!.t === from;
  if (before && !startsOnPoint) out.push({ at: iso(from), price: before.price });
  for (let i = lo; i < hi; i++) out.push({ at: iso(sorted[i]!.t), price: sorted[i]!.price });
  return out;
}

/**
 * The prices of the `windowMin` minutes that end at `at`, oldest first.
 * A pool price only changes when someone swaps, so the series is a step
 * function: the last price before the window is carried forward and returned
 * as a point at the window start. `inclusive` (default true) keeps points at
 * `at` itself; pass false to see the market just before a trade made at `at`.
 */
export function windowPrices(
  series: PricePoint[],
  at: string | number,
  windowMin: number,
  opts: { inclusive?: boolean } = {},
): PricePoint[] {
  const atMs = typeof at === "number" ? at : Date.parse(at);
  return windowOfSorted(sortPrices(series), atMs, windowMin, opts.inclusive ?? true);
}

// ---------- Extraction ----------

export interface ExtractHabitsOptions {
  /** Windows to try, in minutes. Default 1, 5, 15, 60, 240. */
  windowsMin?: number[];
  /** Smallest drop, in percent, that counts as a dip. Default 0.2. */
  minDipPct?: number;
  /** Supporting buys a habit needs. Default 5. */
  minTrades?: number;
}

interface TimedTrade {
  t: number;
  trade: Trade;
}

const isBuy = (t: Trade) => t.tokenIn === BASE_TOKEN && t.tokenOut !== BASE_TOKEN;
const isSell = (t: Trade) => t.tokenOut === BASE_TOKEN && t.tokenIn !== BASE_TOKEN;

/** Trades in time order; equal times are ordered by transaction ID so input order never matters. */
function sortTrades(trades: Trade[]): TimedTrade[] {
  return trades
    .map((trade) => ({ t: Date.parse(trade.ts), trade }))
    .sort((a, b) => a.t - b.t || (a.trade.txId < b.trade.txId ? -1 : a.trade.txId > b.trade.txId ? 1 : 0));
}

/**
 * Median gain of one token's sells over the buys they close, in percent.
 * Sells are matched to buys first-in-first-out by token quantity; prices are
 * the trades' own execution prices (HBAR per token). A sell of tokens that
 * were never bought in this history is not matched. Undefined with fewer than
 * three matched sells, or when the median is not a gain.
 */
function takeProfitPct(tokenTrades: TimedTrade[]): number | undefined {
  const lots: { qty: number; price: number }[] = [];
  const gains: number[] = [];
  for (const { trade } of tokenTrades) {
    if (isBuy(trade)) {
      lots.push({ qty: trade.amountOut, price: trade.amountIn / trade.amountOut });
      continue;
    }
    let left = trade.amountIn;
    let qty = 0;
    let cost = 0;
    while (left > EPS && lots.length) {
      const lot = lots[0]!;
      const take = Math.min(lot.qty, left);
      qty += take;
      cost += take * lot.price;
      left -= take;
      lot.qty -= take;
      if (lot.qty <= EPS) lots.shift();
    }
    if (qty <= EPS) continue;
    const sellPrice = trade.amountOut / trade.amountIn;
    gains.push((sellPrice / (cost / qty) - 1) * 100);
  }
  if (gains.length < MIN_MATCHED_SELLS) return undefined;
  const m = round(median(gains), 2);
  return m > 0 ? m : undefined;
}

/**
 * Find buy-the-dip habits in an account's swaps. Pure code, no LLM.
 *
 * A buy is HBAR for a token. Its dip is the price change over the preceding
 * window, measured just before the buy: price points at or after the buy's
 * own time are left out, because the buy itself moves the pool. The change is
 * measured exactly as the live card does (`priceChangePct`: oldest price in
 * the window to the newest), so a habit and the card drafted from it agree.
 *
 * Per token the shortest window wins that has at least `minTrades` dip buys
 * and at least 80% as many as the best window. Fewer than `minTrades` dip
 * buys in every window gives no habit. Buys that do not follow a dip, and
 * buys that follow the account's own sell of the token, are not evidence.
 * The result does not depend on input order.
 */
export function extractHabits(
  trades: Trade[],
  pricesByToken: Record<string, PricePoint[]>,
  opts: ExtractHabitsOptions = {},
): Habit[] {
  const windows = [...new Set(opts.windowsMin ?? [1, 5, 15, 60, 240])].sort((a, b) => a - b);
  const minDipPct = opts.minDipPct ?? 0.2;
  const minTrades = opts.minTrades ?? 5;

  // The same swap passed twice counts once.
  const seen = new Set<string>();
  const key = (t: Trade) => `${t.txId}|${t.tokenIn}|${t.tokenOut}`;
  const ordered = sortTrades(trades.filter((t) => !seen.has(key(t)) && Boolean(seen.add(key(t)))));
  const tokens = [...new Set(ordered.filter((x) => isBuy(x.trade)).map((x) => x.trade.tokenOut))].sort();
  const habits: Habit[] = [];

  for (const token of tokens) {
    const series = pricesByToken[token];
    if (!series?.length) continue;
    const sorted = sortPrices(series);
    const buys = ordered.filter((x) => isBuy(x.trade) && x.trade.tokenOut === token);

    // Every swap out of the token, whatever it was swapped for.
    const sells = ordered.filter((x) => x.trade.tokenIn === token);
    const perWindow = windows.map((windowMin) => ({
      windowMin,
      support: buys.flatMap(({ t, trade }) => {
        // A drop the account made itself is not a dip it reacted to: a buy that follows
        // its own sell of the token inside the window is a round trip, not evidence.
        // Sells for HBAR worth, together, less than half the buy are too small to be the
        // cause and are ignored. A sell for another token has no HBAR value here and always counts.
        const before = sells.filter((s) => s.t < t && s.t >= t - windowMin * MS_PER_MIN);
        const ownSell =
          before.some((s) => s.trade.tokenOut !== BASE_TOKEN) ||
          before.reduce((sum, s) => sum + s.trade.amountOut, 0) >= OWN_SELL_SHARE * trade.amountIn;
        if (ownSell) return [];
        const dip = priceChangePct({ now: iso(t), prices: windowOfSorted(sorted, t, windowMin, false) }, windowMin);
        return dip !== null && dip <= -minDipPct + EPS ? [{ t, trade, dip }] : [];
      }),
    }));
    // The shortest window that explains nearly as many buys as the best one. A long window
    // can pick up a few extra buys from a slow drift that has nothing to do with the habit.
    const most = Math.max(0, ...perWindow.map((w) => w.support.length));
    const enough = Math.max(minTrades, 1);
    const best = perWindow.find((w) => w.support.length >= Math.max(WINDOW_SHARE * most, enough));
    if (!best) continue;

    const s = best.support;
    const gaps = s.slice(1).map((x, i) => (x.t - s[i]!.t) / MS_PER_MIN);
    const tp = takeProfitPct(ordered.filter((x) => (isBuy(x.trade) ? x.trade.tokenOut : isSell(x.trade) ? x.trade.tokenIn : "") === token));
    // Numbers that do not survive rounding (dust-sized buys) give no habit.
    const habit = HabitSchema.safeParse({
        token,
        medianDipPct: Math.min(round(median(s.map((x) => x.dip)), 2), -0.01),
        medianSize: round(median(s.map((x) => x.trade.amountIn)), 4),
        medianGapMin: gaps.length ? round(median(gaps), 1) : 0,
        ...(tp === undefined ? {} : { takeProfitPct: tp }),
        count: s.length,
        periodDays: round((s[s.length - 1]!.t - s[0]!.t) / MS_PER_MIN / MIN_PER_DAY, 4),
        evidenceTxIds: s.map((x) => x.trade.txId),
        windowMin: best.windowMin,
    });
    if (habit.success) habits.push(habit.data);
  }

  return habits.sort((a, b) => b.count - a.count || (a.token < b.token ? -1 : 1));
}

// ---------- From a habit to a card, a sentence and a hash ----------

/** A length of time in the unit that reads best: "4 minutes", "1.5 hours", "3 days". */
function duration(minutes: number): string {
  const [n, unit] =
    minutes < 120
      ? [round(minutes, minutes < 10 ? 1 : 0), "minute"]
      : minutes < 2 * MIN_PER_DAY
        ? [round(minutes / 60, 1), "hour"]
        : [round(minutes / MIN_PER_DAY, 1), "day"];
  return `${formatAmount(n)} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * A habit as one plain sentence, in every wording Alter may show. All are built
 * by code from the habit's numbers only; they say the same thing. The first is
 * the default. `symbol` is a display name for the token.
 */
export function habitSentenceVariants(habit: Habit, symbol?: string): string[] {
  const token = symbol ?? habit.token;
  const n = habit.count;
  const period = duration(habit.periodDays * MIN_PER_DAY);
  const dip = `${formatAmount(Math.abs(habit.medianDipPct))}%`;
  const window = duration(habit.windowMin);
  const size = `${formatAmount(habit.medianSize)} HBAR`;
  const gap = duration(habit.medianGapMin);
  const sold =
    habit.takeProfitPct === undefined ? "" : ` You usually sold about ${formatAmount(habit.takeProfitPct)}% above your buy price.`;
  return [
    `In ${n} trade${n === 1 ? "" : "s"} over ${period} you bought ${token} after it fell about ${dip} within ${window}, usually with ${size}, about every ${gap}.`,
    `Over ${period} you made ${n} trade${n === 1 ? "" : "s"} buying ${token} after its price fell about ${dip} within ${window}, usually spending ${size} each time, roughly every ${gap}.`,
    `You bought ${token} ${n} time${n === 1 ? "" : "s"} in ${period}, each after a drop of about ${dip} within ${window}, usually with ${size} and about ${gap} apart.`,
  ].map((main) => main + sold);
}

/** The default wording of a habit (the first of `habitSentenceVariants`). */
export function habitSentence(habit: Habit, symbol?: string): string {
  return habitSentenceVariants(habit, symbol)[0]!;
}

/**
 * Default exposure stop of a habit card: it stops buying once the token is half of the
 * wallet's value, so a habit can never turn the whole wallet into one token on its own.
 * The owner can change it before arming.
 */
export const DEFAULT_HABIT_MAX_EXPOSURE_PCT = 50;

/**
 * A draft card for a habit; the owner can edit every number before arming.
 * The trigger is 0.8 x the median dip, so a typical trade of the owner clears
 * it; the wait is half the median gap, in whole minutes, at least CARD_MIN_WAIT_MIN;
 * the size is at least CARD_MIN_SIZE_HBAR; the card
 * stops at DEFAULT_HABIT_MAX_EXPOSURE_PCT of the wallet.
 */
export function habitToCard(habit: Habit): CardInput {
  return CardInputSchema.parse({
    sourceText: habitSentence(habit),
    conditions: {
      priceChangePct: Math.min(round(0.8 * habit.medianDipPct, 2), -0.01),
      windowMin: habit.windowMin,
      minMinutesSinceLastTrade: Math.max(CARD_MIN_WAIT_MIN, Math.floor(habit.medianGapMin / 2)),
      maxExposurePct: DEFAULT_HABIT_MAX_EXPOSURE_PCT,
    },
    action: { tokenOut: habit.token, sizeAmount: Math.max(CARD_MIN_SIZE_HBAR, habit.medianSize) },
  });
}

/** A shorter window wins when it has at least this share of the best window's supporting buys. */
const WINDOW_SHARE = 0.8;

/**
 * A token's symbol is set by whoever created the token, so it is shown only when
 * it is short and plain (letters, digits, dots). Otherwise the token ID is shown.
 */
export function safeTokenSymbol(symbol: string | null | undefined, tokenId: string): string {
  return symbol && /^[A-Za-z][A-Za-z0-9.]{0,11}$/.test(symbol) ? symbol : tokenId;
}

/** A buy is not evidence when the account's sells of the token just before it add up to at least this share of the buy's size. */
const OWN_SELL_SHARE = 0.5;

/**
 * Guard for a sentence that came back from an LLM. The model is not trusted to
 * write: it may only pick one of the sentences code built from the habit
 * (`habitSentenceVariants`). True only when `sentence` is exactly one of them
 * (spaces aside). Anything else is dropped and the first variant is shown.
 *
 * Earlier versions tried to check free re-wordings (first a list of banned
 * words, then a list of allowed ones). Two reviews showed both could be made
 * to state results, advice or reversed facts with allowed words, so free text
 * is no longer accepted at all.
 */
export function sentenceUsesOnlyHabitNumbers(sentence: string, habit: Habit, symbol?: string): boolean {
  const given = sentence.trim().replace(/\s+/g, " ");
  return habitSentenceVariants(habit, symbol).includes(given);
}

/** The text a habit's evidence hash is taken over (the caller takes the sha256). Evidence order does not matter. */
export function habitEvidenceHashInput(habit: Habit): string {
  return canonicalJson({ ...habit, evidenceTxIds: [...habit.evidenceTxIds].sort() });
}
