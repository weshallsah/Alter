import { sortPrices, windowOfSorted } from "./habits.js";
import { matchCard } from "./match.js";
import { BASE_TOKEN, ReplayReportSchema, type Card, type CardAction, type CardConditions, type PricePoint, type ReplayReport, type Trade } from "./schemas.js";

const MS_PER_MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export interface ReplayOptions {
  /** A fire coincides with a real buy made at most this many minutes after it. Default: the card's window. */
  toleranceMin?: number;
  /** Start of the period (ISO). Earlier prices still feed the first windows. Default: no bound. */
  from?: string;
  /** End of the period (ISO). Default: no bound. */
  to?: string;
}

/**
 * Replay a card over past prices and compare its fires with the owner's real
 * buys of the same token. Counts only: when it would have fired, and whether
 * the owner bought around then.
 *
 * The card is checked at every price point (a pool price only changes when
 * someone swaps) with the same `matchCard` the live worker uses. (The worker samples the
 * price every few seconds; here the last price before the window is carried
 * forward to its start, which comes to the same thing.) Exposure is taken as 0 because it is unknown for the past; the
 * wait runs from the previous simulated fire. No trade is simulated, so the
 * replayed prices are the real ones, including the moves the owner's own buys
 * made: with no wait, a card can fire again at the owner's buy while the dip
 * is still inside the window.
 *
 * A fire is paired with the first real buy made at or after it, within the
 * tolerance; each buy is paired at most once.
 */
export function replayCard(
  card: { conditions: CardConditions; action: CardAction },
  prices: PricePoint[],
  trades: Trade[],
  opts: ReplayOptions = {},
): ReplayReport {
  const { conditions, action } = card;
  const toleranceMin = opts.toleranceMin ?? conditions.windowMin;
  const from = opts.from === undefined ? -Infinity : Date.parse(opts.from);
  const to = opts.to === undefined ? Infinity : Date.parse(opts.to);
  const inPeriod = (t: number) => t >= from && t <= to;
  const armed: Card = { id: "00000000-0000-4000-8000-000000000000", sourceText: "replay", status: "armed", conditions, action };

  const sell = action.side === "sell";
  // Past exposure is unknown: a buy card takes it as 0 (never blocked), a sell card as fully held (never blocked).
  const exposurePct = sell ? 100 : 0;
  const sorted = sortPrices(prices);
  const fireTimes: number[] = [];
  let lastFire: number | null = null;
  let previous: number | undefined;
  for (const { t } of sorted) {
    if (!inPeriod(t) || t === previous) continue;
    previous = t;
    const market = { now: iso(t), prices: windowOfSorted(sorted, t, conditions.windowMin, true) };
    if (matchCard(armed, market, { lastTradeAt: lastFire === null ? null : iso(lastFire), exposurePct })) {
      fireTimes.push(t);
      lastFire = t;
    }
  }

  // The owner's real trades on the card's side: buys of the token for HBAR, or sells of it for HBAR.
  const buys = trades
    .filter((x) => (sell ? x.tokenIn === action.tokenOut && x.tokenOut === BASE_TOKEN : x.tokenIn === BASE_TOKEN && x.tokenOut === action.tokenOut))
    .map((x) => ({ t: Date.parse(x.ts), txId: x.txId }))
    .filter((x) => inPeriod(x.t))
    .sort((a, b) => a.t - b.t || (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0));

  // The owner reacts to a drop, so their buy comes at or after the moment the card
  // fires. Both lists are in time order: each fire takes the first unmatched buy at
  // or after it, if that buy is within the tolerance. A buy before the fire never counts.
  const tolerance = toleranceMin * MS_PER_MIN;
  let next = 0;
  const fires = fireTimes.map((t) => {
    while (next < buys.length && buys[next]!.t < t) next++;
    const buy = buys[next];
    if (!buy || buy.t > t + tolerance) return { at: iso(t) };
    next++;
    return { at: iso(t), matchedTxId: buy.txId };
  });
  const coincided = fires.filter((f) => f.matchedTxId !== undefined).length;

  return ReplayReportSchema.parse({
    fired: fires.length,
    coincided,
    extra: fires.length - coincided,
    missed: buys.length - coincided,
    realTrades: buys.length,
    toleranceMin,
    fires,
  });
}
