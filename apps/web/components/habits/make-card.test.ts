import { CARD_MIN_SIZE_HBAR, CARD_MIN_WAIT_MIN, CardInputSchema } from "@alter/core";
import { describe, expect, it } from "vitest";
import { formFromDraft, MADE_MAX_EXPOSURE_PCT, MAKE_CARD_DEFAULTS, madeTokenSymbol, parseMakeCard, SAUCE_TOKEN_ID } from "./make-card";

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

  it("opens a card taught in words with its own numbers, a rise and its exposure kept", () => {
    const drop = { conditions: { priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 50 }, action: { tokenOut: SAUCE_TOKEN_ID, sizeAmount: 2 } };
    expect(formFromDraft(drop)).toEqual({ side: "buy", token: SAUCE_TOKEN_ID, drop: "8", window: "1440", size: "2", wait: "5040" });
    const back = parseMakeCard(formFromDraft(drop));
    expect(back.ok && back.draft.conditions).toEqual(drop.conditions);

    const rise = { conditions: { priceChangePct: 3, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 40 }, action: { tokenOut: SAUCE_TOKEN_ID, sizeAmount: 1 } };
    const form = formFromDraft(rise);
    expect(form).toMatchObject({ rise: true, exposure: 40, drop: "3" });
    const r = parseMakeCard(form);
    expect(r.ok && r.draft.conditions).toEqual(rise.conditions);
    expect(r.ok && r.sentence).toMatch(/rises 3%/);
    expect(parseMakeCard({ ...form, drop: "0" })).toEqual({ ok: false, error: "The rise must be a percent above 0, like 0.5." });
  });

  it("opens a sell card taught in words as a sell, with its share of the holding", () => {
    const sell = { conditions: { priceChangePct: 4, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 0 }, action: { side: "sell" as const, tokenOut: SAUCE_TOKEN_ID, sellPct: 30 } };
    const form = formFromDraft(sell);
    expect(form).toEqual({ side: "sell", token: SAUCE_TOKEN_ID, drop: "4", window: "60", size: "30", wait: "30" });
    const r = parseMakeCard(form);
    expect(r.ok && r.draft.conditions).toEqual(sell.conditions);
    expect(r.ok && r.draft.action).toEqual(sell.action);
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

describe("making a card on another token", () => {
  it("names a listed token by its symbol, and another by the name read from Hedera", () => {
    expect(madeTokenSymbol("0.0.5449")).toBe("USDC");
    const usdc = parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: "0.0.5449" }, "OTHER");
    expect(usdc.ok && usdc.sentence).toMatch(/^When USDC falls/);
    const tie = parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: "0.0.777" }, "TIE");
    expect(tie.ok && tie.tokenSymbol).toBe("TIE");
    expect(parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: "0.0.777" }).ok && madeTokenSymbol("0.0.777")).toBe("0.0.777");
  });
});
