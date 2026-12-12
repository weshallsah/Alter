// Acceptance tests, docs/exits/contract.md §9 stage 4 (exit-move): §2.9 typicalMovePct and exitLines.
import { describe, expect, it } from "vitest";
import { M0, M5, M6, M_OWN } from "./__fixtures__/exits/synthetic.js";
import { exitLines, takeProfitFloorPct, typicalMovePct, type TypicalMove } from "./exits.js";

const move = (medianPct: number): TypicalMove => ({ medianPct, windows: 6, from: "2026-01-01T00:10:00.000Z", to: "2026-01-01T20:30:00.000Z" });

describe("typicalMovePct", () => {
  it("M6 gives median 2 over 6 windows", () => {
    const m = typicalMovePct(M6, M_OWN);
    expect(m).toEqual({ medianPct: 2, windows: 6, from: M6[0]!.at, to: M6[M6.length - 1]!.at });
  });

  it("own trades are left out, upper-case hashes too", () => {
    // With the own steps counted, windows 0–3 would move 1.02 × 1.10 − 1 = 12.2% and the median would be 12.2.
    expect(typicalMovePct(M6, new Set())).toEqual(expect.objectContaining({ medianPct: 12.2, windows: 6 }));
    expect(typicalMovePct(M6, M_OWN)!.medianPct).toBe(2);
  });

  it("input order doesn't matter", () => {
    expect(typicalMovePct([...M6].reverse(), M_OWN)).toEqual(typicalMovePct(M6, M_OWN));
  });

  it("M5 (5 windows) gives null", () => {
    expect(typicalMovePct(M5, M_OWN)).toBeNull();
  });

  it("M0 (median 0) gives null, so exitLines gives the defaults", () => {
    const m = typicalMovePct(M0, new Set());
    expect(m).toBeNull();
    expect(exitLines(m, 100)).toEqual({ takeProfitPct: 4, stopLossPct: 6, floorPct: 1.8, basis: "default" });
  });
});

describe("exitLines", () => {
  it("exitLines measured 2 at 100 bps → X 2, Y 3, floor 1.8", () => {
    expect(exitLines(move(2), 100)).toEqual({ takeProfitPct: 2, stopLossPct: 3, floorPct: 1.8, basis: "measured" });
  });

  it("measured 1 → X 1.8, Y 2", () => {
    expect(exitLines(move(1), 100)).toEqual({ takeProfitPct: 1.8, stopLossPct: 2, floorPct: 1.8, basis: "measured" });
  });

  it("measured 40 → X 40, Y 50", () => {
    expect(exitLines(move(40), 100)).toEqual({ takeProfitPct: 40, stopLossPct: 50, floorPct: 1.8, basis: "measured" });
  });

  it("exitLines default at 100 bps → 4 and 6", () => {
    expect(exitLines(null, 100)).toEqual({ takeProfitPct: 4, stopLossPct: 6, floorPct: 1.8, basis: "default" });
  });

  it("default at 500 bps → 5.8 and 6", () => {
    expect(exitLines(null, 500)).toEqual({ takeProfitPct: 5.8, stopLossPct: 6, floorPct: 5.8, basis: "default" });
  });

  it("takeProfitFloorPct(null) = 1", () => {
    expect(takeProfitFloorPct(null)).toBe(1);
    expect(takeProfitFloorPct(100)).toBe(1.8);
    expect(takeProfitFloorPct(50)).toBe(1.3);
    expect(takeProfitFloorPct(0)).toBe(1);
  });
});
