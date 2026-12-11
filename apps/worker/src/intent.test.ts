import { describe, expect, it } from "vitest";
import { sha256 } from "./agent.js";
import { ethToWei, expectedSlippageBps, exposurePct, minOutFor, spotEthOut, spotOut, weiToEth } from "./intent.js";

describe("intent maths", () => {
  it("converts ETH to wei without float drift", () => {
    expect(ethToWei(1)).toBe(10n ** 18n);
    expect(ethToWei(0.1 + 0.2)).toBe(300_000_000_000_000_000n);
    expect(weiToEth(1_500_000_000_000_000n)).toBe(0.0015);
  });
  it("spot output uses the token's decimals", () => {
    expect(spotOut(0.001, 0.00002, 18)).toBeGreaterThan(49n * 10n ** 18n);
    expect(spotOut(1, 0.5, 6)).toBe(2_000_000n);
  });
  it("spot ETH out of a sale is in wei", () => {
    expect(spotEthOut(50n * 10n ** 18n, 0.00002, 18)).toBe(10n ** 15n);
  });
  it("expected slippage is the shortfall of the quote against spot", () => {
    expect(expectedSlippageBps(10_000n, 9_970n)).toBe(30);
    expect(expectedSlippageBps(10_000n, 10_050n)).toBe(0);
  });
  it("minimum output applies the Charter's slippage to the spot output", () => {
    expect(minOutFor(10_000n, 100)).toBe(9_900n);
    expect(minOutFor(0n, 100)).toBe(1n);
  });
  it("exposure is the token's share of ETH plus token value", () => {
    const eth = ethToWei(0.03);
    expect(exposurePct(eth, 0n, 0.00002, 18)).toBe(0);
    // 500 tokens at 0.00002 ETH = 0.01 ETH of 0.04 ETH.
    expect(exposurePct(eth, 500n * 10n ** 18n, 0.00002, 18)).toBeCloseTo(25);
    expect(exposurePct(0n, 0n, 0.00002, 18)).toBe(0);
  });
});

describe("sha256", () => {
  it("is the hex digest the intent hash is stored as", () => {
    expect(sha256("intent")).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256("intent")).toBe(sha256("intent"));
    expect(sha256("intent")).not.toBe(sha256("charter"));
  });
});
