// Pure parts of "Make your own card": the typed numbers checked against the core card floors, as a draft.

import { CARD_MIN_SELL_PCT, CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema, canonicalTokenId, listedToken, renderCard, TokenIdSchema } from "@alter/core";
import { isSell, type CardDraft, type TradeSide } from "@/lib/types";

/** SaucerSwap's SAUCE on Hedera testnet: the token a new card starts on. */
export const SAUCE_TOKEN_ID = "0.0.1183558";

/** Same cap habit drafts use (core's DEFAULT_HABIT_MAX_EXPOSURE_PCT). */
export const MADE_MAX_EXPOSURE_PCT = 50;

export interface MakeCardForm {
  /** Buy after a drop with HBAR, or sell a share of the holding after a rise. */
  side: TradeSide;
  token: string;
  /** The size of the price move in percent, as typed; its direction is `rise`. */
  drop: string;
  window: string;
  /** HBAR per buy, or percent of the holding per sale. */
  size: string;
  wait: string;
  /** The move is a rise. Left out: a drop for a buy, a rise for a sell. A card taught in words may buy after a rise. */
  rise?: boolean;
  /** Kept from a card taught in words; the form has no field for it. Left out: the side's own default. */
  exposure?: number;
}

export const MAKE_CARD_DEFAULTS: MakeCardForm = { side: "buy", token: SAUCE_TOKEN_ID, drop: "0.5", window: "1", size: "2", wait: String(CARD_MIN_WAIT_MIN) };

/** What the move and size start at when the owner switches side. */
export const SIDE_DEFAULTS: Record<TradeSide, Pick<MakeCardForm, "drop" | "size">> = { buy: { drop: "0.5", size: "2" }, sell: { drop: "1", size: "25" } };

/** The symbol to show for a token ID: a listed token's symbol, else the ID. */
export function madeTokenSymbol(tokenId: string): string {
  const id = canonicalTokenId(tokenId);
  return listedToken(id)?.symbol ?? id;
}

/** The form for a card Alter compiled from the owner's words, so it opens with their numbers. */
export function formFromDraft(d: Pick<CardDraft, "conditions" | "action">): MakeCardForm {
  const c = d.conditions;
  const a = d.action;
  const sell = isSell(a);
  const rise = c.priceChangePct > 0;
  return {
    side: sell ? "sell" : "buy",
    token: a.tokenOut,
    drop: String(Math.abs(c.priceChangePct)),
    window: String(c.windowMin),
    size: String(sell ? a.sellPct : a.sizeAmount),
    wait: String(c.minMinutesSinceLastTrade),
    ...(rise !== sell ? { rise } : {}),
    ...(c.maxExposurePct !== defaultExposure(sell) ? { exposure: c.maxExposurePct } : {}),
  };
}

/** A buy stops once the token is half the vault; a sell has no floor and sells its share while any is held. */
const defaultExposure = (sell: boolean) => (sell ? 0 : MADE_MAX_EXPOSURE_PCT);

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

/** The typed card checked as the api will; the first problem is the one shown. */
export function parseMakeCard(f: MakeCardForm, readSymbol?: string): { ok: true; draft: CardDraft; tokenSymbol: string; sentence: string } | { ok: false; error: string } {
  const token = canonicalTokenId(f.token);
  const drop = num(f.drop);
  const windowMin = num(f.window);
  const size = num(f.size);
  const wait = num(f.wait);
  if (!TokenIdSchema.safeParse(token).success) return { ok: false, error: "A Hedera token ID looks like 0.0.1183558." };
  const sell = f.side === "sell";
  const rise = f.rise ?? sell;
  const move = rise ? "rise" : "drop";
  if (!Number.isFinite(drop) || drop <= 0) return { ok: false, error: `The ${move} must be a percent above 0, like ${sell ? "1" : "0.5"}.` };
  if (drop > 50) return { ok: false, error: `Alter would almost never ${sell ? "sell" : "buy"} after a ${move} above 50%.` };
  if (!Number.isInteger(windowMin) || windowMin < 1 || windowMin > 1440) return { ok: false, error: "The window must be whole minutes, from 1 to 1440." };
  if (sell) {
    if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "The share must be a percent of the holding, like 25." };
    if (size < CARD_MIN_SELL_PCT) return { ok: false, error: `A sell card must sell at least ${CARD_MIN_SELL_PCT}% of the holding each time.` };
    if (size > 100) return { ok: false, error: "A sell card cannot sell more than 100% of the holding." };
  } else {
    if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "The size must be an amount of HBAR, like 2." };
    if (size < CARD_MIN_SIZE_HBAR) return { ok: false, error: `A card must spend at least ${CARD_MIN_SIZE_HBAR} HBAR each time it buys.` };
    if (size > 100_000) return { ok: false, error: "The size can be at most 100,000 HBAR." };
  }
  if (!Number.isInteger(wait) || wait < 0) return { ok: false, error: `The wait must be whole minutes, like ${CARD_MIN_WAIT_MIN}.` };
  if (wait < CARD_MIN_WAIT_MIN) return { ok: false, error: `A card must wait at least ${CARD_MIN_WAIT_MIN} minutes between trades.` };

  // A listed token's symbol wins: testnet has several tokens per symbol, and the list names the right one.
  const tokenSymbol = listedToken(token)?.symbol ?? readSymbol ?? token;
  const conditions = { priceChangePct: rise ? drop : -drop, windowMin, minMinutesSinceLastTrade: wait, maxExposurePct: f.exposure ?? defaultExposure(sell) };
  const card: Pick<CardDraft, "conditions" | "action"> = sell
    ? { conditions, action: { side: "sell", tokenOut: token, sellPct: size } }
    : { conditions, action: { tokenOut: token, sizeAmount: size } };
  const sentence = renderCard(card, tokenSymbol);
  const draft: CardDraft = { sourceText: `Made by you: ${sentence}`, ...card };
  // The schema has the last word, so nothing the api would refuse gets this far.
  const checked = CardInputSchema.safeParse(draft);
  if (!checked.success) return { ok: false, error: checked.error.issues[0]?.message ?? "These numbers do not make a card." };
  return { ok: true, draft, tokenSymbol, sentence };
}
