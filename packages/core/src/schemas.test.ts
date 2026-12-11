import { describe, expect, it } from "vitest";
import { CardInputSchema, CharterInputSchema, TokenIdSchema, canonicalJson, canonicalTokenId, charterHashInput, normalizeTokenId, sameTokenId } from "./index.js";

const WETH = "0x4200000000000000000000000000000000000006";
const TOKEN_A = "0x1234567890abcdef1234567890abcdef12345678";
const TOKEN_B = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
const upper = (a: string) => `0x${a.slice(2).toUpperCase()}`;

const charter = {
  allowedTokens: [TOKEN_A],
  bannedTokens: [],
  maxTradeAmount: 2,
  dailyCapAmount: 10,
  maxSlippageBps: 100,
  statement: "Only small tAAPL buys.",
};

describe("schemas", () => {
  it("accepts a valid charter input", () => {
    expect(CharterInputSchema.safeParse(charter).success).toBe(true);
  });
  it("accepts only lowercase token addresses", () => {
    for (const ok of [WETH, TOKEN_A, "0x0000000000000000000000000000000000000000"]) expect(TokenIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of [upper(TOKEN_A), `${WETH} `, WETH.slice(0, -1), `${WETH}0`, "0x", "ETH", ""]) expect(TokenIdSchema.safeParse(bad).success).toBe(false);
    expect(CharterInputSchema.safeParse({ ...charter, bannedTokens: [upper(TOKEN_A)] }).success).toBe(false);
  });
  it("compares token IDs however they are written", () => {
    expect(normalizeTokenId(upper(TOKEN_A))).toBe(TOKEN_A);
    expect(canonicalTokenId(` ${upper(TOKEN_A)} `)).toBe(TOKEN_A);
    expect(canonicalTokenId("ETH")).toBe("ETH");
    expect(sameTokenId(upper(TOKEN_A), TOKEN_A)).toBe(true);
    expect(sameTokenId(WETH, TOKEN_A)).toBe(false);
  });
  it("rejects a token that is not an address", () => {
    expect(CharterInputSchema.safeParse({ ...charter, allowedTokens: ["SAUCE"] }).success).toBe(false);
  });
  it("rejects a card with a non-positive size", () => {
    const result = CardInputSchema.safeParse({
      sourceText: "Buy the dip",
      conditions: { priceChangePct: -5, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 20 },
      action: { tokenOut: TOKEN_A, sizeAmount: 0 },
    });
    expect(result.success).toBe(false);
  });
  it("refuses cards below the floors, in plain words", () => {
    const base = {
      sourceText: "Buy the dip",
      conditions: { priceChangePct: -5, windowMin: 60, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
      action: { tokenOut: TOKEN_A, sizeAmount: 0.00005 },
    };
    expect(CardInputSchema.safeParse(base).success).toBe(true);
    const fail = (patch: { conditions?: object; action?: object }) => {
      const r = CardInputSchema.safeParse({ ...base, conditions: { ...base.conditions, ...patch.conditions }, action: { ...base.action, ...patch.action } });
      return r.success ? null : r.error.issues[0]!.message;
    };
    expect(fail({ conditions: { minMinutesSinceLastTrade: 4 } })).toBe("A card must wait at least 5 minutes between trades.");
    expect(fail({ conditions: { minMinutesSinceLastTrade: 0 } })).toMatch(/at least 5 minutes/);
    expect(fail({ action: { sizeAmount: 0.00004 } })).toBe("A card must spend at least 0.00005 ETH each time it buys.");
    expect(fail({ conditions: { maxExposurePct: 51 } })).toBe("A card must stop buying by the time the token is 50% of the wallet.");
    expect(fail({ conditions: { maxExposurePct: 100 } })).toMatch(/50%/);
  });
});

describe("canonical JSON", () => {
  it("does not depend on key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }));
  });
  it("charter hash input ignores token order but not content", () => {
    const two = { ...charter, allowedTokens: [TOKEN_B, TOKEN_A] };
    expect(charterHashInput(two)).toBe(charterHashInput({ ...two, allowedTokens: [TOKEN_A, TOKEN_B] }));
    expect(charterHashInput(charter)).not.toBe(charterHashInput({ ...charter, maxTradeAmount: 3 }));
  });
});
