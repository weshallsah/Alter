import type { Card, CardAgentState, MarketState } from "./schemas.js";

export interface ConditionResult {
  name: "price_change" | "cooldown" | "exposure";
  pass: boolean;
  detail: string;
}

const MS_PER_MIN = 60_000;
const round = (n: number, digits = 2) => Number(n.toFixed(digits));

/**
 * Percent change of the token's price over the last `windowMin` minutes:
 * from the oldest price inside the window to the newest price. Null when
 * the window holds fewer than two prices.
 */
export function priceChangePct(market: MarketState, windowMin: number): number | null {
  const now = Date.parse(market.now);
  const from = now - windowMin * MS_PER_MIN;
  const inWindow = market.prices
    .map((p) => ({ t: Date.parse(p.at), price: p.price }))
    .filter((p) => p.t >= from && p.t <= now)
    .sort((a, b) => a.t - b.t);
  const first = inWindow[0];
  const last = inWindow[inWindow.length - 1];
  if (!first || !last || first.t === last.t) return null;
  return ((last.price - first.price) / first.price) * 100;
}

/** Every condition of a card with its result. Pure. */
export function checkCard(card: Card, market: MarketState, agent: CardAgentState): ConditionResult[] {
  const c = card.conditions;

  const change = priceChangePct(market, c.windowMin);
  const wanted = `${c.priceChangePct < 0 ? "a drop" : "a rise"} of ${Math.abs(c.priceChangePct)}% within ${c.windowMin} min`;
  const priceCheck: ConditionResult =
    change === null
      ? { name: "price_change", pass: false, detail: `Not enough price history yet for ${wanted}.` }
      : {
          name: "price_change",
          pass: c.priceChangePct < 0 ? change <= c.priceChangePct : change >= c.priceChangePct,
          detail: `Price moved ${round(change)}% in the last ${c.windowMin} min; the card wants ${wanted}.`,
        };

  const minutesSince =
    agent.lastTradeAt === null ? null : (Date.parse(market.now) - Date.parse(agent.lastTradeAt)) / MS_PER_MIN;
  const cooldownCheck: ConditionResult = {
    name: "cooldown",
    pass: minutesSince === null || minutesSince >= c.minMinutesSinceLastTrade,
    detail:
      minutesSince === null
        ? "The card has not fired before."
        : `The card last fired ${round(minutesSince, 1)} min ago; it waits ${c.minMinutesSinceLastTrade} min between trades.`,
  };

  // A buy card stops at a ceiling; a sell card at a floor, and never fires with nothing to sell.
  const exposureCheck: ConditionResult =
    card.action.side === "sell"
      ? {
          name: "exposure",
          pass: agent.exposurePct > c.maxExposurePct,
          detail:
            agent.exposurePct <= 0
              ? "The wallet holds none of the token, so there is nothing to sell."
              : `The token is ${round(agent.exposurePct)}% of the wallet; the card keeps at least ${c.maxExposurePct}%.`,
        }
      : {
          name: "exposure",
          pass: agent.exposurePct < c.maxExposurePct,
          detail: `The token is ${round(agent.exposurePct)}% of the wallet; the card stops at ${c.maxExposurePct}%.`,
        };

  return [priceCheck, cooldownCheck, exposureCheck];
}

/**
 * True when an armed card should fire now. Pure.
 * All three conditions must hold: the price move over the window, the wait
 * since the card last fired, and the wallet's exposure to the token.
 */
export function matchCard(card: Card, market: MarketState, agent: CardAgentState): boolean {
  if (card.status !== "armed") return false;
  return checkCard(card, market, agent).every((r) => r.pass);
}
