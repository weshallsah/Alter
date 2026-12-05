import { canonicalJson } from "./canonical.js";
import { formatAmount } from "./evaluate.js";
import { priceChangePct } from "./match.js";
import { BASE_TOKEN, CARD_MIN_SELL_PCT, CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema, HabitSchema, type CardInput, type Habit, type PricePoint, type Trade } from "./schemas.js";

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
 * One side's habit for one token, before the schema: the shortest window with enough supporting trades.
 * Buy: HBAR for the token after a drop, not right after the account's own sell of it.
 * Sell: the token for HBAR after a rise, not right after the account's own buy of it.
 */
function findHabit(
  side: "buy" | "sell",
  token: string,
  ordered: TimedTrade[],
  sorted: TimedPrice[],
  windows: number[],
  minMovePct: number,
  minTrades: number,
) {
  const sell = side === "sell";
  const trades = ordered.filter((x) => (sell ? isSell(x.trade) && x.trade.tokenIn === token : isBuy(x.trade) && x.trade.tokenOut === token));
  if (!trades.length) return null;
  // HBAR size of a trade: spent on a buy, received for a sell.
  const hbar = (t: Trade) => (sell ? t.amountOut : t.amountIn);
  // The opposite trades in the same token: for a buy every swap out of the token, whatever it was swapped for;
  // for a sell every swap into it.
  const opposite = ordered.filter((x) => (sell ? x.trade.tokenOut === token : x.trade.tokenIn === token));
  const perWindow = windows.map((windowMin) => ({
    windowMin,
    support: trades.flatMap(({ t, trade }) => {
      // A move the account made itself is not one it reacted to: a trade that follows its own opposite
      // trade of the token inside the window is a round trip, not evidence. Opposite trades worth, together,
      // less than half this one are too small to be the cause and are ignored. One against another token
      // has no HBAR value here and always counts.
      const before = opposite.filter((s) => s.t < t && s.t >= t - windowMin * MS_PER_MIN);
      const own =
        before.some((s) => (sell ? s.trade.tokenIn : s.trade.tokenOut) !== BASE_TOKEN) ||
        before.reduce((sum, s) => sum + (sell ? s.trade.amountIn : s.trade.amountOut), 0) >= OWN_SELL_SHARE * hbar(trade);
      if (own) return [];
      const move = priceChangePct({ now: iso(t), prices: windowOfSorted(sorted, t, windowMin, false) }, windowMin);
      if (move === null) return [];
      const fits = sell ? move >= minMovePct - EPS : move <= -minMovePct + EPS;
      return fits ? [{ t, trade, move }] : [];
    }),
  }));
  // The shortest window that explains nearly as many trades as the best one. A long window
  // can pick up a few extra trades from a slow drift that has nothing to do with the habit.
  const most = Math.max(0, ...perWindow.map((w) => w.support.length));
  const best = perWindow.find((w) => w.support.length >= Math.max(WINDOW_SHARE * most, Math.max(minTrades, 1)));
  if (!best) return null;
  const s = best.support;
  const gaps = s.slice(1).map((x, i) => (x.t - s[i]!.t) / MS_PER_MIN);
  const med = round(median(s.map((x) => x.move)), 2);
  return {
    token,
    // Numbers that do not survive rounding give no habit (the schema refuses them).
    medianDipPct: sell ? Math.max(med, 0.01) : Math.min(med, -0.01),
    medianSize: round(median(s.map((x) => hbar(x.trade))), 4),
    medianGapMin: gaps.length ? round(median(gaps), 1) : 0,
    count: s.length,
    periodDays: round((s[s.length - 1]!.t - s[0]!.t) / MS_PER_MIN / MIN_PER_DAY, 4),
    evidenceTxIds: s.map((x) => x.trade.txId),
    windowMin: best.windowMin,
  };
}

/**
 * For each sell in `evidence`, the share of the holding it sold, in percent: the holding is what this
 * history bought minus what it sold before. Sells of more than the history shows held are left out.
 */
function sellShares(tokenTrades: TimedTrade[], evidence: Set<string>): number[] {
  let held = 0;
  const shares: number[] = [];
  for (const { trade } of tokenTrades) {
    if (isBuy(trade)) {
      held += trade.amountOut;
      continue;
    }
    if (evidence.has(trade.txId) && held > EPS && trade.amountIn <= held + EPS) shares.push(Math.min(100, (trade.amountIn / held) * 100));
    held = Math.max(0, held - trade.amountIn);
  }
  return shares;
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
  const tokens = [...new Set(ordered.flatMap((x) => (isBuy(x.trade) ? [x.trade.tokenOut] : isSell(x.trade) ? [x.trade.tokenIn] : [])))].sort();
  const habits: Habit[] = [];

  for (const token of tokens) {
    const series = pricesByToken[token];
    if (!series?.length) continue;
    const sorted = sortPrices(series);
    const tokenTrades = ordered.filter((x) => (isBuy(x.trade) ? x.trade.tokenOut : isSell(x.trade) ? x.trade.tokenIn : "") === token);
    const tp = takeProfitPct(tokenTrades);
    const buy = findHabit("buy", token, ordered, sorted, windows, minDipPct, minTrades);
    if (buy) {
      const habit = HabitSchema.safeParse({ ...buy, ...(tp === undefined ? {} : { takeProfitPct: tp }) });
      if (habit.success) habits.push(habit.data);
    }
    const sell = findHabit("sell", token, ordered, sorted, windows, minDipPct, minTrades);
    if (sell) {
      const shares = sellShares(tokenTrades, new Set(sell.evidenceTxIds));
      const habit = HabitSchema.safeParse({ side: "sell", ...sell, ...(shares.length ? { medianSellPct: round(median(shares), 1) } : {}) });
      if (habit.success) habits.push(habit.data);
    }
  }

  // Most supported first; for one token the buy habit comes before the sell habit.
  return habits.sort((a, b) => b.count - a.count || (a.token < b.token ? -1 : a.token > b.token ? 1 : a.side === "sell" ? 1 : b.side === "sell" ? -1 : 0));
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
  if (habit.side === "sell") {
    const share = habit.medianSellPct === undefined ? "" : `, about ${formatAmount(habit.medianSellPct)}% of what you held`;
    const got = `${size}`;
    return [
      `In ${n} trade${n === 1 ? "" : "s"} over ${period} you sold ${token} after it rose about ${dip} within ${window}, usually for ${got}${share}, about every ${gap}.`,
      `Over ${period} you made ${n} trade${n === 1 ? "" : "s"} selling ${token} after its price rose about ${dip} within ${window}, usually getting ${got} each time${share}, roughly every ${gap}.`,
      `You sold ${token} ${n} time${n === 1 ? "" : "s"} in ${period}, each after a rise of about ${dip} within ${window}, usually for ${got}${share} and about ${gap} apart.`,
    ];
  }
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
/** Share of the holding a sell card drafted from a habit sells when the history does not show the holding. */
export const DEFAULT_SELL_PCT = 50;

/**
 * A draft card for a habit; the owner can edit every number before arming.
 * The trigger is 0.8 x the median dip, so a typical trade of the owner clears
 * it; the wait is half the median gap, in whole minutes, at least CARD_MIN_WAIT_MIN;
 * the size is at least CARD_MIN_SIZE_HBAR; the card
 * stops at DEFAULT_HABIT_MAX_EXPOSURE_PCT of the wallet.
 */
export function habitToCard(habit: Habit): CardInput {
  if (habit.side === "sell") {
    // Sell: 0.8 x the median rise; the share is the habit's median share of the holding, else half;
    // no floor (0): it may sell down to nothing, as the owner's own sells did.
    return CardInputSchema.parse({
      sourceText: habitSentence(habit),
      conditions: {
        priceChangePct: Math.max(round(0.8 * habit.medianDipPct, 2), 0.01),
        windowMin: habit.windowMin,
        minMinutesSinceLastTrade: Math.max(CARD_MIN_WAIT_MIN, Math.floor(habit.medianGapMin / 2)),
        maxExposurePct: 0,
      },
      action: { side: "sell", tokenOut: habit.token, sellPct: Math.min(100, Math.max(CARD_MIN_SELL_PCT, Math.round(habit.medianSellPct ?? DEFAULT_SELL_PCT))) },
    });
  }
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
