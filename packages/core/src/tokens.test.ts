import { describe, expect, it } from "vitest";
import { listedToken, listedTokenBySymbol, poolHealth, priceImpactPct, SMALL_POOL_ETH, type ListedToken } from "./tokens.js";
import { TokenIdSchema } from "./schemas.js";

const LISTED: ListedToken[] = [
  { tokenId: "0x1234567890abcdef1234567890abcdef12345678", symbol: "tAAPL", name: "Test AAPL (testnet, not a real stock)" },
  { tokenId: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd", symbol: "tNVDA", name: "Test NVDA (testnet, not a real stock)" },
];

describe("listed tokens", () => {
  it("are looked up in the list the caller passes, by address or symbol", () => {
    for (const t of LISTED) expect(TokenIdSchema.safeParse(t.tokenId).success).toBe(true);
    expect(listedToken(LISTED, LISTED[0]!.tokenId)?.symbol).toBe("tAAPL");
    expect(listedToken(LISTED, LISTED[1]!.tokenId.toUpperCase().replace("0X", "0x"))?.symbol).toBe("tNVDA");
    expect(listedToken(LISTED, "0x0000000000000000000000000000000000000001")).toBeUndefined();
    expect(listedToken([], LISTED[0]!.tokenId)).toBeUndefined();
    expect(listedTokenBySymbol(LISTED, " TAAPL ")?.tokenId).toBe(LISTED[0]!.tokenId);
    expect(listedTokenBySymbol(LISTED, "TSLA")).toBeUndefined();
  });

  it("rates a pool as none, small or ok", () => {
    expect(poolHealth(null)).toBe("none");
    expect(poolHealth(0)).toBe("none");
    expect(poolHealth(SMALL_POOL_ETH - 0.0001)).toBe("small");
    expect(poolHealth(SMALL_POOL_ETH)).toBe("ok");
    expect(poolHealth(0.01)).toBe("ok");
  });

  it("estimates the price impact of a buy", () => {
    expect(priceImpactPct(0.0001, 0.0099)).toBeCloseTo(1);
    expect(priceImpactPct(2, 0)).toBe(Infinity);
  });
});
