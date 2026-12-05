import { describe, expect, it } from "vitest";
import { ago, agoText, axisTicks, hbar, niceTicks, price, spanTicks, valueAt } from "./scale";

describe("activity scales", () => {
  it("rounds count axes to whole steps", () => {
    expect(niceTicks(2, 3, true)).toEqual([0, 1, 2]);
    expect(niceTicks(7, 3, true)).toEqual([0, 5, 10]);
    expect(niceTicks(0, 3, true)).toEqual([0, 1]);
    expect(niceTicks(1.4)).toEqual([0, 0.5, 1, 1.5]);
  });

  it("spans price axes without forcing zero", () => {
    const t = spanTicks(0.0201, 0.0212);
    expect(t[0]).toBeLessThanOrEqual(0.0201);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(0.0212);
    expect(t.length).toBeLessThanOrEqual(5);
    expect(spanTicks(5, 5).length).toBeGreaterThan(1);
  });

  it("keeps price ticks distinct when the line barely moves", () => {
    for (const [lo, hi] of [[0.017966301324791767, 0.017966301324791767], [0.0179663013247917, 0.0179663013247918], [0.017966, 0.0179665]]) {
      const t = spanTicks(lo, hi);
      expect(new Set(t).size).toBe(t.length);
      expect(new Set(t.map(price)).size).toBe(t.length);
      expect(t[0]).toBeLessThanOrEqual(lo);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(hi);
    }
  });

  it("says how long ago in short words", () => {
    expect(ago(8_000)).toEqual({ value: 8, unit: "s" });
    expect(ago(4 * 60_000 + 10_000)).toEqual({ value: 4, unit: "min" });
    expect(ago(3 * 3_600_000)).toEqual({ value: 3, unit: "h" });
    expect(agoText(2000)).toBe("just now");
  });

  it("labels the axis on round times only", () => {
    const from = Date.UTC(2026, 11, 5, 0, 0) + new Date(Date.UTC(2026, 11, 5)).getTimezoneOffset() * 60_000;
    const ticks = axisTicks(from, 60_000, 60, "1h", 600);
    expect(ticks).toEqual([0, 15, 30, 45]);
  });

  it("reads HBAR and interpolates prices", () => {
    expect(hbar(1.5)).toBe("1.5");
    expect(hbar(0)).toBe("0");
    expect(valueAt([{ t: 0, v: 1 }, { t: 10, v: 2 }], 5)).toBe(1.5);
    expect(valueAt([{ t: 0, v: 1 }], 5)).toBeNull();
  });
});
