import { DEFAULT_HABIT_MAX_EXPOSURE_PCT, sortPrices, type TimedPrice } from "./habits.js";
import { replayCard } from "./replay.js";
import { CARD_MIN_SIZE_HBAR, CardInputSchema, type CardAction, type CardConditions, type PricePoint, type TradeSide } from "./schemas.js";

// Rules Alter finds on its own, in a token's past prices (no LLM, no owner history). Each candidate rule is
// replayed with the live matcher, and each time it would have fired we look at the price a while later.
// Only rules that would mostly have been right, by more than the pool fees, are suggested. Counts and
// percentages of price moves only: past prices, never a forecast.

const MS_PER_MIN = 60_000;

/** Trigger sizes tried, in percent. */
export const SUGGEST_MOVES_PCT = [2, 3, 5, 8, 12] as const;
/** Windows tried, in minutes. */
export const SUGGEST_WINDOWS_MIN = [60, 240, 1440] as const;
/** A fire is judged by the price this long after it. */
export const SUGGEST_HORIZON_MIN = 1440;
/** Least scored fires for a rule to count. */
export const SUGGEST_MIN_FIRES = 3;
/** Least share of scored fires that went the rule's way. */
export const SUGGEST_MIN_WIN_RATE = 0.6;
/** Least median move in the rule's favour, in percent: above a round trip's pool fees (2 × 0.3%). */
export const SUGGEST_MIN_MEDIAN_MOVE_PCT = 1;
/** Share of the holding a suggested sell card sells. */
export const SUGGEST_SELL_PCT = 25;
/** Most HBAR a suggested buy spends per trade. */
export const SUGGEST_MAX_SIZE_HBAR = 5;
/** Buy size when the owner has no Charter. */
export const SUGGEST_DEFAULT_SIZE_HBAR = 1;
/** Least wait between a suggested card's trades, in minutes. */
export const SUGGEST_MIN_WAIT_MIN = 60;

/** What a suggestion rests on. Counts and price moves only. */
export interface SuggestionEvidence {
  /** Times the rule would have fired in the period. */
  fires: number;
  /** Fires old enough to judge (the horizon had passed by the last price). */
  scored: number;
  /** Scored fires after which the price went the rule's way. */
  wins: number;
  /** wins / scored, 0..1. */
  winRate: number;
  /** Median price move in the rule's favour after a scored fire, in percent (a buy: rise; a sell: fall). */
  medianMovePct: number;
  horizonMin: number;
  /** First and last price used. */
  from: string;
  to: string;
  pricePoints: number;
  /** Up to the 5 latest scored fires: when, the price then, and the price at the horizon. */
  examples: { at: string; price: number; after: number }[];
}

export interface SuggestedRule {
  side: TradeSide;
  conditions: CardConditions;
  action: CardAction;
  evidence: SuggestionEvidence;
  /** Same token, side and numbers give the same key: used to update, not duplicate. */
  ruleKey: string;
}

export interface SuggestOptions {
  /** The Charter's per-trade limit; a buy spends half of it, between CARD_MIN_SIZE_HBAR and SUGGEST_MAX_SIZE_HBAR. */
  maxTradeAmount?: number | null;
  /** Which sides to try. Default both. */
  sides?: readonly TradeSide[];
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** HBAR a suggested buy spends: half the per-trade limit, kept between the card floor and SUGGEST_MAX_SIZE_HBAR. */
export function suggestedBuySize(maxTradeAmount?: number | null): number {
  if (!maxTradeAmount || !(maxTradeAmount > 0)) return SUGGEST_DEFAULT_SIZE_HBAR;
  return round(Math.min(SUGGEST_MAX_SIZE_HBAR, Math.max(CARD_MIN_SIZE_HBAR, maxTradeAmount / 2)), 2);
}

/** The key that says two rules are the same: token, side and every number. */
export function ruleKeyOf(rule: { conditions: CardConditions; action: CardAction }): string {
  const { conditions: c, action: a } = rule;
  const size = a.side === "sell" ? `sell:${a.sellPct}` : `buy:${a.sizeAmount}`;
  return [a.tokenOut, size, c.priceChangePct, c.windowMin, c.minMinutesSinceLastTrade, c.maxExposurePct].join("|");
}

/** Every rule tried for one token and side, as valid card inputs. */
export function candidateRules(tokenId: string, side: TradeSide, opts: SuggestOptions = {}): { conditions: CardConditions; action: CardAction }[] {
  const out: { conditions: CardConditions; action: CardAction }[] = [];
  for (const windowMin of SUGGEST_WINDOWS_MIN) {
    for (const move of SUGGEST_MOVES_PCT) {
      const card = CardInputSchema.parse({
        sourceText: "suggested",
        conditions: {
          priceChangePct: side === "sell" ? move : -move,
          windowMin,
          minMinutesSinceLastTrade: Math.max(SUGGEST_MIN_WAIT_MIN, windowMin),
          maxExposurePct: side === "sell" ? 0 : DEFAULT_HABIT_MAX_EXPOSURE_PCT,
        },
        action: side === "sell" ? { side: "sell", tokenOut: tokenId, sellPct: SUGGEST_SELL_PCT } : { tokenOut: tokenId, sizeAmount: suggestedBuySize(opts.maxTradeAmount) },
      });
      out.push({ conditions: card.conditions, action: card.action });
    }
  }
  return out;
}

/** The last price at or before `t`, from prices in time order; undefined before the first. */
function priceAt(sorted: TimedPrice[], t: number): TimedPrice | undefined {
  let lo = 0;
  let hi = sorted.length - 1;
  let found: TimedPrice | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]!.t <= t) {
      found = sorted[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Replays one rule over the prices and judges each fire by the price SUGGEST_HORIZON_MIN later. */
export function scoreRule(rule: { conditions: CardConditions; action: CardAction }, prices: PricePoint[]): SuggestionEvidence | null {
  const sorted = sortPrices(prices);
  if (sorted.length < 2) return null;
  const sell = rule.action.side === "sell";
  const last = sorted[sorted.length - 1]!.t;
  const horizon = SUGGEST_HORIZON_MIN * MS_PER_MIN;
  const report = replayCard(rule, prices, []);
  const judged: { at: string; price: number; after: number; move: number }[] = [];
  for (const f of report.fires) {
    const t = Date.parse(f.at);
    if (t + horizon > last) continue; // too recent to judge
    const then = priceAt(sorted, t);
    const later = priceAt(sorted, t + horizon);
    if (!then || !later) continue;
    const change = (later.price / then.price - 1) * 100;
    judged.push({ at: f.at, price: then.price, after: later.price, move: sell ? -change : change });
  }
  const wins = judged.filter((j) => j.move > 0).length;
  return {
    fires: report.fired,
    scored: judged.length,
    wins,
    winRate: judged.length ? round(wins / judged.length, 4) : 0,
    medianMovePct: judged.length ? round(median(judged.map((j) => j.move)), 2) : 0,
    horizonMin: SUGGEST_HORIZON_MIN,
    from: new Date(sorted[0]!.t).toISOString(),
    to: new Date(last).toISOString(),
    pricePoints: sorted.length,
    examples: judged.slice(-5).map(({ at, price, after }) => ({ at, price, after })),
  };
}

/** Whether evidence clears every bar for a suggestion. */
export const qualifies = (e: SuggestionEvidence) =>
  e.scored >= SUGGEST_MIN_FIRES && e.winRate >= SUGGEST_MIN_WIN_RATE && e.medianMovePct >= SUGGEST_MIN_MEDIAN_MOVE_PCT;

/** Better first: win rate, then median move, then more fires, then the smaller trigger (fixed order). */
export function compareSuggestions(a: SuggestedRule, b: SuggestedRule): number {
  return (
    b.evidence.winRate - a.evidence.winRate ||
    b.evidence.medianMovePct - a.evidence.medianMovePct ||
    b.evidence.scored - a.evidence.scored ||
    Math.abs(a.conditions.priceChangePct) - Math.abs(b.conditions.priceChangePct) ||
    a.conditions.windowMin - b.conditions.windowMin
  );
}

/** The best qualifying rule for each side of one token, best first. Empty when none qualifies. */
export function suggestRules(tokenId: string, prices: PricePoint[], opts: SuggestOptions = {}): SuggestedRule[] {
  const out: SuggestedRule[] = [];
  for (const side of opts.sides ?? (["buy", "sell"] as const)) {
    const kept: SuggestedRule[] = [];
    for (const rule of candidateRules(tokenId, side, opts)) {
      const evidence = scoreRule(rule, prices);
      if (evidence && qualifies(evidence)) kept.push({ side, ...rule, evidence, ruleKey: ruleKeyOf(rule) });
    }
    kept.sort(compareSuggestions);
    if (kept[0]) out.push(kept[0]);
  }
  return out.sort(compareSuggestions);
}

/** One line on what the suggestion rests on, in plain words. */
export function evidenceSentence(e: SuggestionEvidence, side: TradeSide): string {
  const dir = side === "sell" ? "lower" : "higher";
  const days = Math.max(1, Math.round((Date.parse(e.to) - Date.parse(e.from)) / 86_400_000));
  const hours = Math.round(e.horizonMin / 60);
  return `In the last ${days} day${days === 1 ? "" : "s"} of prices this rule would have ${side === "sell" ? "sold" : "bought"} ${e.fires} time${e.fires === 1 ? "" : "s"}; ${e.wins} of ${e.scored} times the price was ${dir} ${hours} hours later (median ${e.medianMovePct}%). Past prices, not a forecast.`;
}
