import { CARD_MIN_SIZE_ETH, CARD_MIN_WAIT_MIN, CardInputSchema } from "@alter/core";
import { describe, expect, it } from "vitest";
import { formFromDraft, MADE_MAX_EXPOSURE_PCT, MAKE_CARD_DEFAULTS, madeTokenSymbol, parseMakeCard } from "./make-card";

const SAUCE_TOKEN_ID = "0x0000000000000000000000000000000000120f46";
const withToken = { ...MAKE_CARD_DEFAULTS, token: SAUCE_TOKEN_ID };

const form = (patch: Partial<typeof MAKE_CARD_DEFAULTS>) => ({ ...withToken, ...patch });
const errorOf = (patch: Partial<typeof MAKE_CARD_DEFAULTS>) => {
  const r = parseMakeCard(form(patch));
  return r.ok ? null : r.error;
};

describe("make your own card", () => {
  it("turns the defaults into a card the api accepts, with the habit drafts' exposure cap", () => {
    const r = parseMakeCard(withToken, "SAUCE");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.conditions).toEqual({ priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: CARD_MIN_WAIT_MIN, maxExposurePct: MADE_MAX_EXPOSURE_PCT });
    expect(r.draft.action).toEqual({ tokenOut: SAUCE_TOKEN_ID, sizeAmount: 0.0001 });
    expect(r.tokenSymbol).toBe("SAUCE");
    expect(r.sentence).toBe("When SAUCE falls 0.5% or more within 1 minute, buy SAUCE with 0.0001 ETH, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.");
    expect(r.draft.sourceText).toBe(`Made by you: ${r.sentence}`);
    expect(CardInputSchema.safeParse(r.draft).success).toBe(true);
  });

  it("writes token addresses in lowercase and shows a token by its address", () => {
    const r = parseMakeCard(form({ token: " 0x0000000000000000000000000000000000120f46 " }));
    expect(r.ok && r.draft.action.tokenOut).toBe(SAUCE_TOKEN_ID);
    expect(madeTokenSymbol("0x000000000000000000000000000000000006F89A")).toBe("0x000000000000000000000000000000000006f89a");
  });

  it("refuses what the core schema refuses, in plain words", () => {
    expect(errorOf({ token: "sauce" })).toBe("A token address is 0x followed by 40 hex digits.");
    expect(errorOf({ drop: "0" })).toBe("The drop must be a percent above 0, like 0.5.");
    expect(errorOf({ drop: "" })).toBe("The drop must be a percent above 0, like 0.5.");
    expect(errorOf({ window: "1.5" })).toBe("The window must be whole minutes, from 1 to 1440.");
    expect(errorOf({ window: "1441" })).toBe("The window must be whole minutes, from 1 to 1440.");
    expect(errorOf({ size: "0.00001" })).toBe(`A card must spend at least ${CARD_MIN_SIZE_ETH} ETH each time it buys.`);
    expect(errorOf({ wait: "2" })).toBe(`A card must wait at least ${CARD_MIN_WAIT_MIN} minutes between trades.`);
    expect(errorOf({ wait: "5.5" })).toBe(`The wait must be whole minutes, like ${CARD_MIN_WAIT_MIN}.`);
    expect(errorOf({ size: String(CARD_MIN_SIZE_ETH), wait: String(CARD_MIN_WAIT_MIN), window: "1440" })).toBeNull();
  });

  it("opens a card taught in words with its own numbers, a rise and its exposure kept", () => {
    const drop = { conditions: { priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 50 }, action: { tokenOut: SAUCE_TOKEN_ID, sizeAmount: 0.002 } };
    expect(formFromDraft(drop)).toEqual({ side: "buy", token: SAUCE_TOKEN_ID, drop: "8", window: "1440", size: "0.002", wait: "5040" });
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
    const r = parseMakeCard({ ...withToken, side: "sell", drop: "2", size: "25" }, "SAUCE");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.action).toEqual({ side: "sell", tokenOut: "0x0000000000000000000000000000000000120f46", sellPct: 25 });
    expect(r.draft.conditions).toMatchObject({ priceChangePct: 2, maxExposurePct: 0 });
    expect(r.sentence).toBe("When SAUCE rises 2% or more within 1 minute, sell 25% of the SAUCE held, at most once every 5 minutes.");
  });
  it("refuses a share outside 1 to 100 percent", () => {
    expect(parseMakeCard({ ...withToken, side: "sell", size: "0.5" })).toEqual({ ok: false, error: "A sell card must sell at least 1% of the holding each time." });
    expect(parseMakeCard({ ...withToken, side: "sell", size: "150" })).toEqual({ ok: false, error: "A sell card cannot sell more than 100% of the holding." });
  });
});

describe("making a card on another token", () => {
  it("names a token by the symbol read from its contract, else by its address", () => {
    const other = "0x0000000000000000000000000000000000000309";
    const tie = parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: other }, "TIE");
    expect(tie.ok && tie.tokenSymbol).toBe("TIE");
    expect(tie.ok && tie.sentence).toMatch(/^When TIE falls/);
    const bare = parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: other });
    expect(bare.ok && bare.tokenSymbol).toBe(other);
    expect(madeTokenSymbol(other)).toBe(other);
  });
  it("asks for a token while none is picked", () => {
    expect(parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: "" })).toEqual({ ok: false, error: "A token address is 0x followed by 40 hex digits." });
  });
});
