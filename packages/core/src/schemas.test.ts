import { describe, expect, it } from "vitest";
import { CardInputSchema, CharterInputSchema, canonicalJson, charterHashInput } from "./index.js";

const charter = {
  allowedTokens: ["0.0.1183558"],
  bannedTokens: [],
  maxTradeAmount: 2,
  dailyCapAmount: 10,
  maxSlippageBps: 100,
  statement: "Only small SAUCE buys.",
};

describe("schemas", () => {
  it("accepts a valid charter input", () => {
    expect(CharterInputSchema.safeParse(charter).success).toBe(true);
  });
  it("rejects a token that is not a Hedera ID", () => {
    expect(CharterInputSchema.safeParse({ ...charter, allowedTokens: ["SAUCE"] }).success).toBe(false);
  });
  it("rejects a card with a non-positive size", () => {
    const result = CardInputSchema.safeParse({
      sourceText: "Buy the dip",
      conditions: { priceChangePct: -5, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 20 },
      action: { tokenOut: "0.0.1183558", sizeAmount: 0 },
    });
    expect(result.success).toBe(false);
  });
});

describe("canonical JSON", () => {
  it("does not depend on key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }));
  });
  it("charter hash input ignores token order but not content", () => {
    const two = { ...charter, allowedTokens: ["0.0.2", "0.0.1"] };
    expect(charterHashInput(two)).toBe(charterHashInput({ ...two, allowedTokens: ["0.0.1", "0.0.2"] }));
    expect(charterHashInput(charter)).not.toBe(charterHashInput({ ...charter, maxTradeAmount: 3 }));
  });
});
