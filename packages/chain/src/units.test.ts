import { describe, expect, it } from "vitest";
import { ethToWei, tokenToUnits, unitsToToken, weiToEth, WEI_PER_ETH } from "./units.js";

describe("ETH and wei", () => {
  it("converts whole ETH to wei exactly, from numbers and from decimal strings", () => {
    expect(ethToWei(1)).toBe(WEI_PER_ETH);
    expect(ethToWei(0.0001)).toBe(100_000_000_000_000n);
    expect(ethToWei(0.00005)).toBe(50_000_000_000_000n);
    expect(ethToWei(0.1)).toBe(100_000_000_000_000_000n);
    expect(ethToWei("0.000000000000000001")).toBe(1n);
    expect(ethToWei("0.12345678")).toBe(123_456_780_000_000_000n);
    expect(ethToWei(1e-7)).toBe(100_000_000_000n);
  });
  it("refuses amounts that are not plain non-negative decimals", () => {
    expect(() => ethToWei(-1)).toThrow();
    expect(() => ethToWei(Number.NaN)).toThrow();
    expect(() => ethToWei(Infinity)).toThrow();
    expect(() => ethToWei("1e-4")).toThrow(/plain decimal/);
    expect(() => ethToWei("")).toThrow();
    expect(() => ethToWei("-0.1")).toThrow();
  });
  it("converts wei back to whole ETH", () => {
    expect(weiToEth(WEI_PER_ETH)).toBe(1);
    expect(weiToEth(100_000_000_000_000n)).toBe(0.0001);
    expect(weiToEth(0n)).toBe(0);
    expect(weiToEth(ethToWei(0.00123456))).toBe(0.00123456);
  });
  it("converts token amounts with the token's decimals", () => {
    expect(tokenToUnits(1.5, 6)).toBe(1_500_000n);
    expect(tokenToUnits("0.00000001", 8)).toBe(1n);
    expect(tokenToUnits(2, 18)).toBe(2n * 10n ** 18n);
    expect(tokenToUnits(3, 0)).toBe(3n);
    expect(unitsToToken(1_500_000n, 6)).toBe(1.5);
    expect(unitsToToken(5n, 0)).toBe(5);
  });
});
