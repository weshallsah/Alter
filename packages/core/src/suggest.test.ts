import { describe, expect, it } from "vitest";
import { CardInputSchema, type PricePoint } from "./schemas.js";
import {
  candidateRules,
  evidenceSentence,
  qualifies,
  ruleKeyOf,
  scoreRule,
  SUGGEST_MIN_WAIT_MIN,
  SUGGEST_MOVES_PCT,
  SUGGEST_WINDOWS_MIN,
  suggestedBuySize,
  suggestRules,
} from "./suggest.js";

const TOKEN = "0x0000000000000000000000000000000000120f46";
const H = 3_600_000;
const T0 = Date.parse("2026-11-01T00:00:00Z");
const at = (ms: number) => new Date(ms).toISOString();

/**
 * Every day: a sharp 6% drop in the first hour, then a slow climb that ends the day 2% above the day before.
 * Buying the dip is right every time; selling a rise is wrong every time.
 */
function dipThenRecover(days: number): PricePoint[] {
  const out: PricePoint[] = [];
  for (let d = 0; d < days; d++) {
    const base = 1.02 ** d;
    out.push({ at: at(T0 + d * 24 * H), price: base });
    for (let h = 1; h < 24; h++) {
      const low = base * 0.94;
      out.push({ at: at(T0 + (d * 24 + h) * H), price: low + ((base * 1.02 - low) * (h - 1)) / 22 });
    }
  }
  return out;
}

/** The opposite: a sharp 6% rise, then a slow fall to 2% under the day before. Selling the rise is right. */
function spikeThenFade(days: number): PricePoint[] {
  const out: PricePoint[] = [];
  for (let d = 0; d < days; d++) {
    const base = 0.98 ** d;
    out.push({ at: at(T0 + d * 24 * H), price: base });
    for (let h = 1; h < 24; h++) {
      const high = base * 1.06;
      out.push({ at: at(T0 + (d * 24 + h) * H), price: high + ((base * 0.98 - high) * (h - 1)) / 22 });
    }
  }
  return out;
}

const flat = (hours: number): PricePoint[] => Array.from({ length: hours }, (_, i) => ({ at: at(T0 + i * H), price: 1 }));

describe("candidateRules", () => {
  it("tries every move and window, as valid cards", () => {
    for (const side of ["buy", "sell"] as const) {
      const rules = candidateRules(TOKEN, side, { maxTradeAmount: 4 });
      expect(rules).toHaveLength(SUGGEST_MOVES_PCT.length * SUGGEST_WINDOWS_MIN.length);
      for (const r of rules) {
        expect(() => CardInputSchema.parse({ sourceText: "x", ...r })).not.toThrow();
        expect(Math.sign(r.conditions.priceChangePct)).toBe(side === "sell" ? 1 : -1);
        expect(r.conditions.minMinutesSinceLastTrade).toBeGreaterThanOrEqual(Math.max(SUGGEST_MIN_WAIT_MIN, r.conditions.windowMin));
        expect(r.action.tokenOut).toBe(TOKEN);
      }
    }
  });

  it("sizes a buy at half the per-trade limit, between 0.00005 and 0.001 ETH", () => {
    expect(suggestedBuySize(0.0004)).toBe(0.0002);
    expect(suggestedBuySize(0.00004)).toBe(0.00005);
    expect(suggestedBuySize(1)).toBe(0.001);
    expect(suggestedBuySize(null)).toBe(0.0001);
    expect(suggestedBuySize(0)).toBe(0.0001);
  });

  it("keys a rule by token, side and every number", () => {
    const [a, b] = candidateRules(TOKEN, "buy");
    expect(ruleKeyOf(a!)).toBe(ruleKeyOf(structuredClone(a!)));
    expect(ruleKeyOf(a!)).not.toBe(ruleKeyOf(b!));
    const [s] = candidateRules(TOKEN, "sell");
    expect(ruleKeyOf(s!)).toContain("sell:");
  });
});

describe("scoreRule", () => {
  const buy5 = candidateRules(TOKEN, "buy").find((r) => r.conditions.priceChangePct === -5 && r.conditions.windowMin === 60)!;

  it("judges each fire by the price 24 hours later", () => {
    const e = scoreRule(buy5, dipThenRecover(20))!;
    expect(e.fires).toBe(20); // every daily drop
    expect(e.scored).toBe(19); // the last one is too recent to judge
    expect(e.wins).toBe(19);
    expect(e.winRate).toBe(1);
    expect(e.medianMovePct).toBeCloseTo(2, 1);
    expect(e.examples).toHaveLength(5);
    expect(e.examples[0]!.after).toBeGreaterThan(e.examples[0]!.price);
    expect(e.pricePoints).toBe(20 * 24);
  });

  it("counts a sell as right when the price fell", () => {
    const sell5 = candidateRules(TOKEN, "sell").find((r) => r.conditions.priceChangePct === 5 && r.conditions.windowMin === 60)!;
    const e = scoreRule(sell5, spikeThenFade(20))!;
    expect(e.scored).toBeGreaterThanOrEqual(3);
    expect(e.winRate).toBe(1);
    expect(e.medianMovePct).toBeGreaterThan(1);
  });

  it("answers null without enough prices, and zero fires on a flat line", () => {
    expect(scoreRule(buy5, [])).toBeNull();
    expect(scoreRule(buy5, flat(1))).toBeNull();
    const e = scoreRule(buy5, flat(24 * 10))!;
    expect(e).toMatchObject({ fires: 0, scored: 0, wins: 0, winRate: 0, medianMovePct: 0 });
    expect(qualifies(e)).toBe(false);
  });
});

describe("suggestRules", () => {
  it("suggests buying the dip, not selling the rise, when dips recover", () => {
    const out = suggestRules(TOKEN, dipThenRecover(30), { maxTradeAmount: 0.0016 });
    expect(out).toHaveLength(1);
    const [s] = out;
    expect(s!.side).toBe("buy");
    expect(s!.conditions.priceChangePct).toBeLessThan(0);
    expect(s!.action).toEqual({ tokenOut: TOKEN, sizeAmount: 0.0008 });
    expect(qualifies(s!.evidence)).toBe(true);
    expect(s!.ruleKey).toBe(ruleKeyOf(s!));
  });

  it("suggests selling the spike when spikes fade", () => {
    const out = suggestRules(TOKEN, spikeThenFade(30));
    expect(out.map((s) => s.side)).toEqual(["sell"]);
    expect(out[0]!.action).toMatchObject({ side: "sell", sellPct: 25 });
  });

  it("picks the same rule every time for the same prices", () => {
    const prices = dipThenRecover(30);
    expect(suggestRules(TOKEN, prices)).toEqual(suggestRules(TOKEN, [...prices].reverse()));
  });

  it("suggests nothing on a flat line, too few days, or a sides list without the right side", () => {
    expect(suggestRules(TOKEN, flat(24 * 30))).toEqual([]);
    expect(suggestRules(TOKEN, dipThenRecover(3))).toEqual([]); // 2 judged fires < 3
    expect(suggestRules(TOKEN, dipThenRecover(30), { sides: ["sell"] })).toEqual([]);
  });

  it("does not suggest a rule that is right but by less than the fees", () => {
    // Dips that recover only 0.5% by the next day.
    const tiny = dipThenRecover(30).map((p, i) => ({ ...p, price: p.price / 1.015 ** Math.floor(i / 24) }));
    const out = suggestRules(TOKEN, tiny, { sides: ["buy"] });
    for (const s of out) expect(s.evidence.medianMovePct).toBeGreaterThanOrEqual(1);
  });
});

describe("evidenceSentence", () => {
  it("says what the rule would have done, and that it is not a forecast", () => {
    const [s] = suggestRules(TOKEN, dipThenRecover(30));
    const text = evidenceSentence(s!.evidence, "buy");
    expect(text).toMatch(/^In the last 30 days of prices this rule would have bought \d+ times; \d+ of \d+ times the price was higher 24 hours later/);
    expect(text).toContain("Past prices, not a forecast.");
  });
});
