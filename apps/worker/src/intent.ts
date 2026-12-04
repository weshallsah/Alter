import { checkCard, type Card, type CardAgentState, type Intent, type MarketState } from "@alter/core";

const TINYBARS_PER_HBAR = 1e8;

export const toTinybar = (hbar: number) => BigInt(Math.round(hbar * TINYBARS_PER_HBAR));
export const fromTinybar = (tinybar: bigint) => Number(tinybar) / TINYBARS_PER_HBAR;

/** Token units a trade would return at the spot price, with no fee and no price impact. */
export function spotOut(amountInHbar: number, priceHbar: number, tokenDecimals: number): bigint {
  return BigInt(Math.floor((amountInHbar / priceHbar) * 10 ** tokenDecimals));
}

/** How far the live quote falls short of the spot price, in basis points (pool fee plus price impact). */
export function expectedSlippageBps(spot: bigint, quoted: bigint): number {
  if (spot <= 0n || quoted >= spot) return 0;
  return Math.min(10_000, Math.round((Number(spot - quoted) / Number(spot)) * 10_000));
}

/** The smallest output accepted on-chain: the spot output less the Charter's maximum slippage. */
export function minOutFor(spot: bigint, maxSlippageBps: number): bigint {
  const min = (spot * BigInt(10_000 - maxSlippageBps)) / 10_000n;
  return min > 0n ? min : 1n;
}

/** Share of the wallet's value held in one token, in percent. Value is HBAR plus that token at the spot price. */
export function exposurePct(walletTinybar: bigint, tokenUnits: bigint, priceHbar: number, tokenDecimals: number): number {
  const tokenValue = (Number(tokenUnits) / 10 ** tokenDecimals) * priceHbar;
  const total = fromTinybar(walletTinybar) + tokenValue;
  return total <= 0 ? 0 : Math.min(100, (tokenValue / total) * 100);
}

export interface IntentInputs {
  id: string;
  card: Card;
  tokenSymbol: string;
  market: MarketState;
  agent: CardAgentState;
  slippageBps: number;
}

/** The intent a matched card produces. The reason is built from the card's own conditions, not by an LLM. */
export function buildIntent(i: IntentInputs): Intent {
  const price = checkCard(i.card, i.market, i.agent).find((c) => c.name === "price_change");
  return {
    id: i.id,
    cardId: i.card.id,
    tokenIn: "HBAR",
    tokenOut: i.card.action.tokenOut,
    tokenOutSymbol: i.tokenSymbol,
    amountIn: i.card.action.sizeAmount,
    expectedSlippageBps: i.slippageBps,
    reason: `Card matched. ${price?.detail ?? ""}`.trim(),
    createdAt: i.market.now,
  };
}
