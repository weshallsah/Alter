import { formatAmount } from "./evaluate.js";
import type { CardAction, CardConditions, Charter } from "./schemas.js";

/** How many rejected asks in a row make the agent suggest a change. */
export const REJECTIONS_BEFORE_PROPOSAL = 2;

export interface CardChange {
  /** The one field that changes. */
  field: "action.sizeAmount";
  from: number;
  to: number;
  /** Why, in plain language, built from the numbers above. */
  reason: string;
}

/**
 * After the owner has rejected a card's asks `rejectedAsks` times, suggest one
 * rule change. Pure and deterministic: a fixed rule, not a model and not learning.
 *
 * The only suggestion made today: a card whose size is above the per-trade
 * limit keeps asking, so offer to lower its size to the limit. Then it trades
 * inside the Charter without asking. Returns null when there is nothing to suggest.
 */
export function proposeChange(
  card: { conditions: CardConditions; action: CardAction },
  charter: Pick<Charter, "maxTradeAmount">,
  rejectedAsks: number,
): CardChange | null {
  if (rejectedAsks < REJECTIONS_BEFORE_PROPOSAL) return null;
  const size = card.action.sizeAmount;
  const limit = charter.maxTradeAmount;
  if (size <= limit) return null;
  return {
    field: "action.sizeAmount",
    from: size,
    to: limit,
    reason: `You rejected this card's last ${rejectedAsks} requests. It asks every time because its size (${formatAmount(size)} HBAR) is above your per-trade limit (${formatAmount(limit)} HBAR). Lowering the size to ${formatAmount(limit)} HBAR would let it trade inside your limit without asking.`,
  };
}

/** The card after a change is applied. */
export function applyChange<T extends { action: CardAction }>(card: T, change: Pick<CardChange, "field" | "to">): T {
  return { ...card, action: { ...card.action, sizeAmount: change.to } };
}
