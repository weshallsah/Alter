import { describe, expect, it } from "vitest";
import { parseAnswer, sellUnits, type Answer } from "./answer.js";

// Acceptance tests, docs/watch/contract.md §12 (answer), green at stage 4.

const ctx = { symbol: "tTSLA" };
const p = (text: string): Answer => parseAnswer(text, ctx);

describe("parseAnswer: every table row", () => {
  const rows: [string, Answer][] = [
    ["do it", { kind: "do_it" }],
    ["yes", { kind: "do_it" }],
    ["yes do it", { kind: "do_it" }],
    ["sell 50%", { kind: "sell_pct", pct: 50 }],
    ["sell 12.5%", { kind: "sell_pct", pct: 12.5 }],
    ["sell 2 shares", { kind: "sell_units", amount: "2" }],
    ["sell 0.5 tokens", { kind: "sell_units", amount: "0.5" }],
    ["sell .25 tTSLA", { kind: "sell_units", amount: "0.25" }],
    ["buy 0.001 eth", { kind: "buy_eth", eth: 0.001 }],
    ["sell 30% if it falls 3% in 1h", { kind: "sell_pct_if", pct: 30, dropPct: 3, windowMin: 60 }],
    ["sell 30% if it drops 3% within 45 min", { kind: "sell_pct_if", pct: 30, dropPct: 3, windowMin: 45 }],
    ["buy 0.0001 eth when it drops 3% in 30m", { kind: "buy_eth_if", eth: 0.0001, dropPct: 3, windowMin: 30 }],
    ["buy 0.0001 eth if it falls 2.5% within 2 hours", { kind: "buy_eth_if", eth: 0.0001, dropPct: 2.5, windowMin: 120 }],
    ["no", { kind: "no" }],
    ["wait", { kind: "no" }],
    ["no wait", { kind: "no" }],
    ["ignore", { kind: "no" }],
    ["not now", { kind: "no" }],
    ["no thanks", { kind: "no" }],
    ["hold", { kind: "no" }],
  ];
  for (const [text, want] of rows) it(`"${text}"`, () => expect(p(text)).toEqual(want));
});

describe("parseAnswer: normalizing", () => {
  it('"no, wait" → no', () => expect(p("no, wait")).toEqual({ kind: "no" }));
  it('"sell 50%" → sell_pct 50', () => expect(p("sell 50%")).toEqual({ kind: "sell_pct", pct: 50 }));
  it('"sell 30% if it falls 3% in 1h" → windowMin 60', () => {
    const a = p("sell 30% if it falls 3% in 1h");
    expect(a.kind).toBe("sell_pct_if");
    expect(a.kind === "sell_pct_if" && a.windowMin).toBe(60);
  });
  it('"buy 0.0001 eth when it drops 3% in 30m" → buy_eth_if', () => {
    expect(p("buy 0.0001 eth when it drops 3% in 30m").kind).toBe("buy_eth_if");
  });
  it('"sell 2 tTSLA" and "sell 2 tsla" → sell_units', () => {
    expect(p("sell 2 tTSLA")).toEqual({ kind: "sell_units", amount: "2" });
    expect(p("sell 2 tsla")).toEqual({ kind: "sell_units", amount: "2" });
    expect(p("sell 2 TSLA")).toEqual({ kind: "sell_units", amount: "2" });
    expect(p("Sell 2 TTSLA")).toEqual({ kind: "sell_units", amount: "2" });
  });
  it("trims, lowercases, strips one trailing punctuation mark and a leading please/ok", () => {
    expect(p("  Do It!  ")).toEqual({ kind: "do_it" });
    expect(p("Please sell 50%.")).toEqual({ kind: "sell_pct", pct: 50 });
    expect(p("ok   do it")).toEqual({ kind: "do_it" });
    expect(p("No?")).toEqual({ kind: "no" });
  });
  it("another stock's ticker is not a unit", () => {
    expect(p("sell 2 aapl").kind).toBe("unknown");
  });
});

describe("parseAnswer: unknown", () => {
  for (const text of ["sell 0%", "sell 101%", "buy 0.00001 eth", "sell 5% if it falls 3% in 25h", "no, sell 50%", "maybe", "sell half", "sell 12.345%", "sell 5% if it falls 51% in 1h", "sell 5% if it falls 3% in 1.5 min"]) {
    it(`"${text}" → unknown`, () => {
      const a = p(text);
      expect(a.kind).toBe("unknown");
      expect(a.kind === "unknown" && typeof a.text).toBe("string");
    });
  }
});

describe("sellUnits", () => {
  it("sellUnits(10n**18n, 50) = 5e17", () => expect(sellUnits(10n ** 18n, 50)).toBe(5n * 10n ** 17n));
  it("sellUnits(1n, 25) = 0n", () => expect(sellUnits(1n, 25)).toBe(0n));
  it("sellUnits(1234567890123456789n, 50) = 617283945061728394n (rounds down)", () => expect(sellUnits(1234567890123456789n, 50)).toBe(617283945061728394n));
  it("keeps 2 decimals of the percent: 12.5% of 1000", () => expect(sellUnits(1000n, 12.5)).toBe(125n));
});
