import { describe, expect, it } from "vitest";
import { hbarInForPriceRise, minOutForSlippage, spotPrice, tokenInForPriceDrop } from "./market.js";
import { idToAddress, txIdForMirror } from "./mirror.js";

// The testnet HBAR/SAUCE pool as read on 2026-12-04 (STEP0_REPORT.md).
const RESERVE_HBAR = 7_562_132_488_614n; // tinybars
const RESERVE_SAUCE = 4_281_420_419_275n; // 6 decimals

/** Uniswap V2 swap with the 0.3% fee: returns the reserves after selling `amountIn` of the first asset. */
function swap(reserveIn: bigint, reserveOut: bigint, amountIn: bigint): [bigint, bigint] {
  const inWithFee = amountIn * 997n;
  const out = (inWithFee * reserveOut) / (reserveIn * 1000n + inWithFee);
  return [reserveIn + amountIn, reserveOut - out];
}

describe("pool maths", () => {
  it("spot price is HBAR per whole token", () => {
    expect(spotPrice(RESERVE_HBAR, RESERVE_SAUCE, 6)).toBeCloseTo(0.017663, 5);
  });

  it.each([0.2, 0.6, 1, 5])("buying with the computed HBAR raises the price by about %s%%", (percent) => {
    const before = spotPrice(RESERVE_HBAR, RESERVE_SAUCE, 6);
    const [hbar, sauce] = swap(RESERVE_HBAR, RESERVE_SAUCE, hbarInForPriceRise(RESERVE_HBAR, percent));
    const moved = (spotPrice(hbar, sauce, 6) / before - 1) * 100;
    expect(Math.abs(moved - percent)).toBeLessThan(percent * 0.02);
  });

  it.each([0.2, 0.6, 1, 5])("selling the computed tokens lowers the price by about %s%%", (percent) => {
    const before = spotPrice(RESERVE_HBAR, RESERVE_SAUCE, 6);
    const [sauce, hbar] = swap(RESERVE_SAUCE, RESERVE_HBAR, tokenInForPriceDrop(RESERVE_SAUCE, percent));
    const moved = (1 - spotPrice(hbar, sauce, 6) / before) * 100;
    expect(Math.abs(moved - percent)).toBeLessThan(percent * 0.02);
  });

  it("minimum output takes the slippage off the quote", () => {
    expect(minOutForSlippage(1_000_000n, 100)).toBe(990_000n);
    expect(minOutForSlippage(1_000_000n, 0)).toBe(1_000_000n);
  });
});

describe("ids", () => {
  it("turns a Hedera ID into its long-zero EVM address", () => {
    expect(idToAddress("0.0.15058")).toBe("0x0000000000000000000000000000000000003ad2");
    expect(idToAddress("0.0.1183558")).toBe("0x0000000000000000000000000000000000120f46");
  });
  it("rejects anything that is not 0.0.x", () => {
    expect(() => idToAddress("SAUCE")).toThrow(/0\.0\.x/);
  });
  it("writes a transaction ID the way the mirror node does", () => {
    expect(txIdForMirror("0.0.11733148@1796414675.430767526")).toBe("0.0.11733148-1796414675-430767526");
  });
});
