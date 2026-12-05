// Pure parts of "Make your own card": the typed numbers checked against the core card floors, as a draft.

import { CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema, canonicalTokenId, renderCard, TokenIdSchema } from "@alter/core";
import type { CardDraft } from "@/lib/types";

/** SaucerSwap's SAUCE on Hedera testnet. */
export const SAUCE_TOKEN_ID = "0.0.1183558";

/** Same cap habit drafts use (core's DEFAULT_HABIT_MAX_EXPOSURE_PCT). */
export const MADE_MAX_EXPOSURE_PCT = 50;

export interface MakeCardForm {
  token: string;
  /** The size of the move, as typed; a drop unless `rise`. */
  drop: string;
  window: string;
  size: string;
  wait: string;
  /** A card taught in words may buy after a rise. */
  rise?: boolean;
  /** Kept from a card taught in words; the form has no field for it. */
  exposure?: number;
}

export const MAKE_CARD_DEFAULTS: MakeCardForm = { token: SAUCE_TOKEN_ID, drop: "0.5", window: "1", size: "2", wait: String(CARD_MIN_WAIT_MIN) };

/** The symbol to show for a token ID: SAUCE is known, any other token shows its ID. */
export function madeTokenSymbol(tokenId: string): string {
  return canonicalTokenId(tokenId) === SAUCE_TOKEN_ID ? "SAUCE" : canonicalTokenId(tokenId);
}

/** The form for a card Alter compiled from the owner's words, so it opens with their numbers. */
export function formFromDraft(d: Pick<CardDraft, "conditions" | "action">): MakeCardForm {
  const c = d.conditions;
  return {
    token: d.action.tokenOut,
    drop: String(Math.abs(c.priceChangePct)),
    window: String(c.windowMin),
    size: String(d.action.sizeAmount),
    wait: String(c.minMinutesSinceLastTrade),
    ...(c.priceChangePct > 0 ? { rise: true } : {}),
    ...(c.maxExposurePct !== MADE_MAX_EXPOSURE_PCT ? { exposure: c.maxExposurePct } : {}),
  };
}

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

/** The typed card checked as the api will; the first problem is the one shown. */
export function parseMakeCard(f: MakeCardForm): { ok: true; draft: CardDraft; tokenSymbol: string; sentence: string } | { ok: false; error: string } {
  const token = canonicalTokenId(f.token);
  const drop = num(f.drop);
  const windowMin = num(f.window);
  const size = num(f.size);
  const wait = num(f.wait);
  if (!TokenIdSchema.safeParse(token).success) return { ok: false, error: "A Hedera token ID looks like 0.0.1183558." };
  const move = f.rise ? "rise" : "drop";
  if (!Number.isFinite(drop) || drop <= 0) return { ok: false, error: `The ${move} must be a percent above 0, like 0.5.` };
  if (drop > 50) return { ok: false, error: `Alter would almost never buy after a ${move} above 50%.` };
  if (!Number.isInteger(windowMin) || windowMin < 1 || windowMin > 1440) return { ok: false, error: "The window must be whole minutes, from 1 to 1440." };
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "The size must be an amount of HBAR, like 2." };
  if (size < CARD_MIN_SIZE_HBAR) return { ok: false, error: `A card must spend at least ${CARD_MIN_SIZE_HBAR} HBAR each time it buys.` };
  if (size > 100_000) return { ok: false, error: "The size can be at most 100,000 HBAR." };
  if (!Number.isInteger(wait) || wait < 0) return { ok: false, error: `The wait must be whole minutes, like ${CARD_MIN_WAIT_MIN}.` };
  if (wait < CARD_MIN_WAIT_MIN) return { ok: false, error: `A card must wait at least ${CARD_MIN_WAIT_MIN} minutes between trades.` };

  const tokenSymbol = madeTokenSymbol(token);
  const card = {
    conditions: { priceChangePct: f.rise ? drop : -drop, windowMin, minMinutesSinceLastTrade: wait, maxExposurePct: f.exposure ?? MADE_MAX_EXPOSURE_PCT },
    action: { tokenOut: token, sizeAmount: size },
  };
  const sentence = renderCard(card, tokenSymbol);
  const draft: CardDraft = { sourceText: `Made by you: ${sentence}`, ...card };
  // The schema has the last word, so nothing the api would refuse gets this far.
  const checked = CardInputSchema.safeParse(draft);
  if (!checked.success) return { ok: false, error: checked.error.issues[0]?.message ?? "These numbers do not make a card." };
  return { ok: true, draft, tokenSymbol, sentence };
}
