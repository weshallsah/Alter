import { describe, expect, it } from "vitest";
import { LISTED_TOKENS, listedToken, poolHealth, priceImpactPct, SMALL_POOL_HBAR } from "./tokens.js";
import { TokenIdSchema } from "./schemas.js";

describe("listed tokens", () => {
  it("are canonical token IDs with one token per symbol", () => {
    for (const t of LISTED_TOKENS) expect(TokenIdSchema.safeParse(t.tokenId).success).toBe(true);
    expect(new Set(LISTED_TOKENS.map((t) => t.symbol)).size).toBe(LISTED_TOKENS.length);
    expect(listedToken("0.0.5449")?.symbol).toBe("USDC");
    expect(listedToken("0.0.4385062")).toBeUndefined();
  });

  it("rates a pool as none, small or ok", () => {
    expect(poolHealth(null)).toBe("none");
    expect(poolHealth(0)).toBe("none");
    expect(poolHealth(SMALL_POOL_HBAR - 1)).toBe("small");
    expect(poolHealth(SMALL_POOL_HBAR)).toBe("ok");
  });

  it("estimates the price impact of a buy", () => {
    expect(priceImpactPct(2, 1_998)).toBeCloseTo(0.1);
    expect(priceImpactPct(2, 0)).toBe(Infinity);
  });
});
