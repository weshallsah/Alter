import { describe, expect, it } from "vitest";
import { poolLine } from "@/components/habits/token-picker";
import { readPool } from "./token-pool";

const USDC = "0x0000000000000000000000000000000000001549";
const TIE = "0x0000000000000000000000000000000000000309";

describe("token pools", () => {
  it("reads a pool, keeping the symbol the token reports", () => {
    expect(readPool(USDC, 200, { symbol: "USDC", poolEth: 130 })).toEqual({ state: "ready", tokenId: USDC, symbol: "USDC", poolEth: 130, health: "ok" });
    expect(readPool(TIE, 200, { symbol: "TIE", poolEth: 0.002 })).toMatchObject({ symbol: "TIE", health: "small" });
    // A symbol that could pass for markup is shown as the address instead.
    expect(readPool(TIE, 200, { symbol: "<b>x</b>", poolEth: 9 })).toMatchObject({ symbol: TIE });
  });

  it("says plainly when there is no pool, no token, or an empty pool", () => {
    expect(readPool(TIE, 404, { symbol: "TIE", noPool: true })).toMatchObject({ state: "none", message: `Uniswap has no ETH pool for TIE (${TIE}), so Alter can't trade it.` });
    expect(readPool(TIE, 404, {})).toMatchObject({ state: "none", message: `Base Sepolia has no token at ${TIE}.` });
    expect(readPool(TIE, 200, { symbol: "TIE", poolEth: 0 })).toMatchObject({ state: "none" });
    expect(readPool(TIE, 502, { error: "boom" })).toEqual({ state: "error", message: "boom" });
  });

  it("words the pool under the picker: its size, or a warning on a small one", () => {
    const ok = readPool(USDC, 200, { symbol: "USDC", poolEth: 130 });
    expect(poolLine(ok, 0.001)).toEqual({ text: "USDC · 130 ETH in its Uniswap pool", tone: "sub" });
    const small = readPool(TIE, 200, { symbol: "TIE", poolEth: 0.002 });
    const line = poolLine(small, 0.001);
    expect(line?.tone).toBe("warn");
    expect(line?.text).toMatch(/^Small pool: 0\.002 ETH\. A 0\.001 ETH buy fills about \d+(\.\d+)?% under the current price, so your slippage limit may refuse some trades\.$/);
    expect(poolLine(small, null)?.text).toMatch(/Each sale moves its price noticeably/);
    expect(poolLine({ state: "idle" }, 2)).toBeNull();
  });
});
