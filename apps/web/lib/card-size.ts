// One place that says how big a card's trade is, so every screen words buy and sell cards the same way.

import { isSell, type CardAction } from "./types";

/** The number the owner sets: HBAR per buy, or percent of the holding per sale. */
export const sizeOf = (a: CardAction): number => (isSell(a) ? a.sellPct : a.sizeAmount);

/** The same action with a new size, in its own unit. */
export const withSize = (a: CardAction, n: number): CardAction => (isSell(a) ? { ...a, sellPct: n } : { ...a, sizeAmount: n });

/** The size's unit as shown after the number. */
export const sizeUnit = (a: CardAction): string => (isSell(a) ? "% of holding" : "HBAR");

/** The label above the size field or figure. */
export const sizeLabel = (a: CardAction): string => (isSell(a) ? "Sell" : "Buy with");

/** "Buy" or "Sell": the card's verb, capitalised. */
export const sideWord = (a: CardAction): string => (isSell(a) ? "Sell" : "Buy");

/** The size as one phrase: "2 HBAR" or "25% of holding". */
export const sizeText = (a: CardAction): string => (isSell(a) ? `${a.sellPct}% of holding` : `${a.sizeAmount} HBAR`);

/** The HBAR side of a trade: spent on a buy, received for a sale. */
export const tradeHbar = (t: { tokenIn: string; amountIn: number; amountOut: number }): number => (t.tokenIn === "HBAR" ? t.amountIn : t.amountOut);

/** The trigger's direction word for a card: a buy follows a drop, a sell a rise. */
export const moveWord = (priceChangePct: number): "Drop" | "Rise" => (priceChangePct < 0 ? "Drop" : "Rise");
