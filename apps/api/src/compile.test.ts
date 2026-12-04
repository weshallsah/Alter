import { describe, expect, it } from "vitest";
import { cardFromExtraction, compilePrompt, type Extraction } from "./compile.js";

const known = [{ tokenId: "0.0.1183558", symbol: "SAUCE" }];
const full: Extraction = {
  isTradingRule: true,
  token: "SAUCE",
  action: "buy",
  direction: "fall",
  percent: 2,
  windowMinutes: 10,
  sizeHbar: 1,
  sizeInOtherUnit: null,
  cooldownMinutes: 5,
  maxExposurePercent: 50,
};

describe("cardFromExtraction", () => {
  it("builds a card and one sentence from a complete rule", () => {
    const r = cardFromExtraction("buy the dip", full, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.conditions).toEqual({ priceChangePct: -2, windowMin: 10, minMinutesSinceLastTrade: 5, maxExposurePct: 50 });
    expect(r.card.action).toEqual({ tokenOut: "0.0.1183558", sizeAmount: 1 });
    expect(r.sentence).toBe(
      "When SAUCE falls 2% or more within 10 minutes, buy SAUCE with 1 HBAR, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.",
    );
    expect(r.notes).toEqual([]);
  });

  const asks: [string, Partial<Extraction>, RegExp][] = [
    ["size missing", { sizeHbar: null }, /How many HBAR/],
    ["size in dollars", { sizeHbar: null, sizeInOtherUnit: "$10" }, /you wrote "\$10"/],
    ["window missing", { windowMinutes: null }, /time window/],
    ["percent missing", { percent: null }, /price move/],
    ["direction missing", { direction: null }, /price move/],
    ["token missing", { token: null }, /Which token/],
    ["unknown token", { token: "DOGE" }, /don't know the token "DOGE"/],
    ["sell rule", { action: "sell" }, /only buy/],
    ["not a rule", { isTradingRule: false }, /could not read/],
  ];
  it.each(asks)("asks instead of guessing: %s", (_name, patch, question) => {
    const r = cardFromExtraction("text", { ...full, ...patch }, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions.join(" ")).toMatch(question);
  });

  it("asks every missing thing at once", () => {
    const r = cardFromExtraction("text", { ...full, sizeHbar: null, windowMinutes: null }, known);
    expect(r.status === "questions" && r.questions.length).toBe(2);
  });

  it("states the defaults it used for optional limits", () => {
    const r = cardFromExtraction("text", { ...full, cooldownMinutes: null, maxExposurePercent: null }, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.conditions.minMinutesSinceLastTrade).toBe(10);
    expect(r.card.conditions.maxExposurePct).toBe(100);
    expect(r.notes).toHaveLength(2);
  });

  it("accepts a token ID the owner typed, and a rise rule", () => {
    const r = cardFromExtraction("text", { ...full, token: "0.0.777", direction: "rise" }, known);
    expect(r.status === "ok" && r.card.action.tokenOut).toBe("0.0.777");
    expect(r.status === "ok" && r.card.conditions.priceChangePct).toBe(2);
  });
});

describe("compilePrompt", () => {
  it("wraps the owner's text as data", () => {
    expect(compilePrompt("buy SAUCE")).toContain("<rule>\nbuy SAUCE\n</rule>");
  });
});
