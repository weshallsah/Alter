import { formatAmount } from "./evaluate.js";
import type { CardAction, CardConditions } from "./schemas.js";

/**
 * A card as one readable sentence, built by code from the structured rule
 * (never by the LLM), so the owner approves exactly what will run.
 */
export function renderCard(card: { conditions: CardConditions; action: CardAction }, tokenSymbol?: string): string {
  const { conditions: c, action: a } = card;
  const token = tokenSymbol ?? a.tokenOut;
  const move = c.priceChangePct < 0 ? "falls" : "rises";
  const parts = [
    `When ${token} ${move} ${formatAmount(Math.abs(c.priceChangePct))}% or more within ${c.windowMin} minute${c.windowMin === 1 ? "" : "s"}, buy ${token} with ${formatAmount(a.sizeAmount)} HBAR`,
  ];
  const limits: string[] = [];
  if (c.minMinutesSinceLastTrade > 0) {
    limits.push(c.minMinutesSinceLastTrade === 1 ? "at most once a minute" : `at most once every ${c.minMinutesSinceLastTrade} minutes`);
  }
  if (c.maxExposurePct < 100) limits.push(`only while ${token} is under ${formatAmount(c.maxExposurePct)}% of the wallet`);
  return `${parts[0]}${limits.length ? `, ${limits.join(" and ")}` : ""}.`;
}
