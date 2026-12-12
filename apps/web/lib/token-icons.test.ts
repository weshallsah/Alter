import { describe, expect, it } from "vitest";
import { LOCAL_LOGOS, resolveTokenIcon } from "./token-icons";

describe("resolveTokenIcon", () => {
  it("returns a shipped logo by symbol, in any case", () => {
    expect(resolveTokenIcon({ symbol: "ETH" })).toBe("/tokens/eth.svg");
    expect(resolveTokenIcon({ symbol: " weth " })).toBe(LOCAL_LOGOS.WETH);
  });

  it("returns null for any other token, so the coin shows", () => {
    expect(resolveTokenIcon({ symbol: "tAAPL" })).toBeNull();
    expect(resolveTokenIcon({ symbol: null })).toBeNull();
    expect(resolveTokenIcon({})).toBeNull();
  });
});
