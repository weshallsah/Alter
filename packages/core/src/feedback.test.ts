import { describe, expect, it } from "vitest";
import { applyChange, proposeChange } from "./index.js";

const card = (sizeAmount: number) => ({
  conditions: { priceChangePct: 0.5, windowMin: 1, minMinutesSinceLastTrade: 30, maxExposurePct: 100 },
  action: { tokenOut: "0.0.1183558", sizeAmount },
});
const charter = { maxTradeAmount: 2 };

describe("proposeChange", () => {
  const table: [string, number, number, number | null][] = [
    // name, card size, rejected asks, proposed size (null = no proposal)
    ["no rejections", 5, 0, null],
    ["one rejection is not enough", 5, 1, null],
    ["two rejections of an above-limit card", 5, 2, 2],
    ["more than two rejections", 5, 4, 2],
    ["size already at the limit", 2, 2, null],
    ["size below the limit", 1, 3, null],
  ];
  it.each(table)("%s", (_name, size, rejected, expected) => {
    const change = proposeChange(card(size), charter, rejected);
    expect(change?.to ?? null).toBe(expected);
    if (change) {
      expect(change.field).toBe("action.sizeAmount");
      expect(change.from).toBe(size);
      expect(change.reason).toMatch(/5 HBAR.*per-trade limit \(2 HBAR\)/);
    }
  });

  it("applyChange changes only the size", () => {
    const before = card(5);
    const after = applyChange(before, { field: "action.sizeAmount", to: 2 });
    expect(after.action).toEqual({ tokenOut: "0.0.1183558", sizeAmount: 2 });
    expect(after.conditions).toEqual(before.conditions);
    expect(before.action.sizeAmount).toBe(5);
  });
});
