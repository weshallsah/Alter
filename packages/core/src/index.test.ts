import { describe, expect, it } from "vitest";
import { CardInputSchema, CharterInputSchema, evaluate } from "./index.js";

describe("core", () => {
  it("accepts a valid charter input", () => {
    const result = CharterInputSchema.safeParse({
      allowedTokens: ["HBAR"],
      bannedTokens: [],
      maxTradeUsd: 25,
      dailyCapUsd: 100,
      maxSlippageBps: 50,
      statement: "Only trade small amounts of HBAR and SAUCE.",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a card with a non-positive size", () => {
    const result = CardInputSchema.safeParse({
      sourceText: "Buy the dip",
      conditions: { priceChangePct: -5, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 20 },
      action: { side: "buy", tokenIn: "HBAR", tokenOut: "SAUCE", sizeUsd: 0 },
    });
    expect(result.success).toBe(false);
  });

  it("evaluate is a stub", () => {
    // @ts-expect-error placeholder arguments until evaluate is implemented
    expect(() => evaluate({}, {}, {})).toThrow("not implemented");
  });
});
