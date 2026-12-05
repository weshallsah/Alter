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

/** Token units to sell: `pct` percent of `held`, rounded down. */
export function sellUnits(held: bigint, pct: number): bigint {
  return (held * BigInt(Math.round(pct * 100))) / 10_000n;
}

/** Tinybars a sale would bring at the spot price, with no fee and no price impact. */
export function spotHbarOut(tokenUnits: bigint, priceHbar: number, tokenDecimals: number): bigint {
  return BigInt(Math.floor((Number(tokenUnits) / 10 ** tokenDecimals) * priceHbar * TINYBARS_PER_HBAR));
}

/**
 * The intent a matched card produces. The reason is built from the card's own conditions, not by an LLM.
 * A sell card needs `sale`: the HBAR the sale is quoted to bring (what the Charter's limits measure) and its size in tokens.
 */
export function buildIntent(i: IntentInputs & { sale?: { hbar: number; tokens: number } }): Intent {
  const price = checkCard(i.card, i.market, i.agent).find((c) => c.name === "price_change");
  const action = i.card.action;
  if (action.side === "sell" && !i.sale) throw new Error("a sell intent needs its quoted sale");
  return {
    id: i.id,
    cardId: i.card.id,
    ...(action.side === "sell" ? { side: "sell" as const, tokenAmount: i.sale!.tokens } : {}),
    tokenIn: "HBAR",
    tokenOut: action.tokenOut,
    tokenOutSymbol: i.tokenSymbol,
    amountIn: action.side === "sell" ? i.sale!.hbar : action.sizeAmount,
    expectedSlippageBps: i.slippageBps,
    reason: `Card matched. ${price?.detail ?? ""}`.trim(),
    createdAt: i.market.now,
  };
}
