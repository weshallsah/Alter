import { describe, expect, it } from "vitest";
import { poolLine } from "@/components/habits/token-picker";
import { readPool } from "./token-pool";

describe("token pools", () => {
  it("reads a pool, keeping a listed token's own symbol over the one Hedera reports", () => {
    expect(readPool("0.0.5449", 200, { symbol: "USDC", poolHbar: 130_081 })).toEqual({ state: "ready", tokenId: "0.0.5449", symbol: "USDC", poolHbar: 130_081, health: "ok" });
    expect(readPool("0.0.777", 200, { symbol: "TIE", poolHbar: 1_600 })).toMatchObject({ symbol: "TIE", health: "small" });
    // A symbol that could pass for markup is shown as the ID instead.
    expect(readPool("0.0.777", 200, { symbol: "<b>x</b>", poolHbar: 9_000 })).toMatchObject({ symbol: "0.0.777" });
  });

  it("says plainly when there is no pool, no token, or an empty pool", () => {
    expect(readPool("0.0.777", 404, { symbol: "TIE", noPool: true })).toMatchObject({ state: "none", message: "SaucerSwap has no HBAR pool for TIE (0.0.777), so Alter can't trade it." });
    expect(readPool("0.0.777", 404, {})).toMatchObject({ state: "none", message: "Hedera testnet has no token 0.0.777." });
    expect(readPool("0.0.777", 200, { symbol: "TIE", poolHbar: 0 })).toMatchObject({ state: "none" });
    expect(readPool("0.0.777", 502, { error: "boom" })).toEqual({ state: "error", message: "boom" });
  });

  it("words the pool under the picker: its size, or a warning on a small one", () => {
    const ok = readPool("0.0.5449", 200, { poolHbar: 130_081 });
    expect(poolLine(ok, 2)).toEqual({ text: "USD Coin · 130,081 HBAR in its SaucerSwap pool", tone: "sub" });
    const small = readPool("0.0.777", 200, { symbol: "TIE", poolHbar: 998 });
    expect(poolLine(small, 2)).toEqual({ text: "Small pool: 998 HBAR. A 2 HBAR buy fills about 0.2% under the current price, so your slippage limit may refuse some trades.", tone: "warn" });
    expect(poolLine(small, null)?.text).toMatch(/Each sale moves its price noticeably/);
    expect(poolLine({ state: "idle" }, 2)).toBeNull();
  });
});
