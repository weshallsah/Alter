import { describe, expect, it } from "vitest";
import { CardInputSchema, CharterInputSchema, TokenIdSchema, canonicalJson, canonicalTokenId, charterHashInput, sameTokenId } from "./index.js";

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
  it("accepts only canonical token IDs", () => {
    for (const ok of ["0.0.0", "0.0.7", "0.0.1183558"]) expect(TokenIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ["0.0.01183558", "0.0.00", "0.0.", "1.0.5", "0.0.5 ", "0.0.-1"]) expect(TokenIdSchema.safeParse(bad).success).toBe(false);
    expect(CharterInputSchema.safeParse({ ...charter, bannedTokens: ["0.0.01183558"] }).success).toBe(false);
  });
  it("compares token IDs however they are written", () => {
    expect(canonicalTokenId("0.0.01183558")).toBe("0.0.1183558");
    expect(canonicalTokenId("0.0.000")).toBe("0.0.0");
    expect(canonicalTokenId("SAUCE")).toBe("SAUCE");
    expect(sameTokenId("0.0.01183558", "0.0.1183558")).toBe(true);
    expect(sameTokenId("0.0.1183558", "0.0.118355")).toBe(false);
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
  it("refuses cards below the floors, in plain words", () => {
    const base = {
      sourceText: "Buy the dip",
      conditions: { priceChangePct: -5, windowMin: 60, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
      action: { tokenOut: "0.0.1183558", sizeAmount: 0.5 },
    };
    expect(CardInputSchema.safeParse(base).success).toBe(true);
    const fail = (patch: { conditions?: object; action?: object }) => {
      const r = CardInputSchema.safeParse({ ...base, conditions: { ...base.conditions, ...patch.conditions }, action: { ...base.action, ...patch.action } });
      return r.success ? null : r.error.issues[0]!.message;
    };
    expect(fail({ conditions: { minMinutesSinceLastTrade: 4 } })).toBe("A card must wait at least 5 minutes between trades.");
    expect(fail({ conditions: { minMinutesSinceLastTrade: 0 } })).toMatch(/at least 5 minutes/);
    expect(fail({ action: { sizeAmount: 0.49 } })).toBe("A card must spend at least 0.5 HBAR each time it buys.");
    expect(fail({ conditions: { maxExposurePct: 51 } })).toBe("A card must stop buying by the time the token is 50% of the wallet.");
    expect(fail({ conditions: { maxExposurePct: 100 } })).toMatch(/50%/);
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
