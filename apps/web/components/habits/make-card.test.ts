import { CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema } from "@alter/core";
import { describe, expect, it } from "vitest";
import { MADE_MAX_EXPOSURE_PCT, MAKE_CARD_DEFAULTS, madeTokenSymbol, parseMakeCard, SAUCE_TOKEN_ID } from "./make-card";

const form = (patch: Partial<typeof MAKE_CARD_DEFAULTS>) => ({ ...MAKE_CARD_DEFAULTS, ...patch });
const errorOf = (patch: Partial<typeof MAKE_CARD_DEFAULTS>) => {
  const r = parseMakeCard(form(patch));
  return r.ok ? null : r.error;
};

describe("make your own card", () => {
  it("turns the defaults into a SAUCE card the api accepts, with the habit drafts' exposure cap", () => {
    const r = parseMakeCard(MAKE_CARD_DEFAULTS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.conditions).toEqual({ priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: CARD_MIN_WAIT_MIN, maxExposurePct: MADE_MAX_EXPOSURE_PCT });
    expect(r.draft.action).toEqual({ tokenOut: SAUCE_TOKEN_ID, sizeAmount: 2 });
    expect(r.tokenSymbol).toBe("SAUCE");
    expect(r.sentence).toBe("When SAUCE falls 0.5% or more within 1 minute, buy SAUCE with 2 HBAR, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.");
    expect(r.draft.sourceText).toBe(`Made by you: ${r.sentence}`);
    expect(CardInputSchema.safeParse(r.draft).success).toBe(true);
  });

  it("writes token IDs the canonical way and shows other tokens by ID", () => {
    const r = parseMakeCard(form({ token: " 0.0.01183558 " }));
    expect(r.ok && r.draft.action.tokenOut).toBe(SAUCE_TOKEN_ID);
    expect(madeTokenSymbol("0.0.456858")).toBe("0.0.456858");
  });

  it("refuses what the core schema refuses, in plain words", () => {
    expect(errorOf({ token: "sauce" })).toBe("A Hedera token ID looks like 0.0.1183558.");
    expect(errorOf({ drop: "0" })).toBe("The drop must be a percent above 0, like 0.5.");
    expect(errorOf({ drop: "" })).toBe("The drop must be a percent above 0, like 0.5.");
    expect(errorOf({ window: "1.5" })).toBe("The window must be whole minutes, from 1 to 1440.");
    expect(errorOf({ window: "1441" })).toBe("The window must be whole minutes, from 1 to 1440.");
    expect(errorOf({ size: "0.1" })).toBe(`A card must spend at least ${CARD_MIN_SIZE_HBAR} HBAR each time it buys.`);
    expect(errorOf({ wait: "2" })).toBe(`A card must wait at least ${CARD_MIN_WAIT_MIN} minutes between trades.`);
    expect(errorOf({ wait: "5.5" })).toBe(`The wait must be whole minutes, like ${CARD_MIN_WAIT_MIN}.`);
    expect(errorOf({ size: String(CARD_MIN_SIZE_HBAR), wait: String(CARD_MIN_WAIT_MIN), window: "1440" })).toBeNull();
  });
});

describe("making a sell card", () => {
  it("sells a share of the holding after a rise, with no floor", () => {
    const r = parseMakeCard({ ...MAKE_CARD_DEFAULTS, side: "sell", drop: "2", size: "25" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.action).toEqual({ side: "sell", tokenOut: "0.0.1183558", sellPct: 25 });
    expect(r.draft.conditions).toMatchObject({ priceChangePct: 2, maxExposurePct: 0 });
    expect(r.sentence).toBe("When SAUCE rises 2% or more within 1 minute, sell 25% of the SAUCE held, at most once every 5 minutes.");
  });
  it("refuses a share outside 1 to 100 percent", () => {
    expect(parseMakeCard({ ...MAKE_CARD_DEFAULTS, side: "sell", size: "0.5" })).toEqual({ ok: false, error: "A sell card must sell at least 1% of the holding each time." });
    expect(parseMakeCard({ ...MAKE_CARD_DEFAULTS, side: "sell", size: "150" })).toEqual({ ok: false, error: "A sell card cannot sell more than 100% of the holding." });
  });
});
