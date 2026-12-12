// Acceptance tests, docs/exits/contract.md §9 stage 4 (exit-match): §2.3 the cost check.
import { describe, expect, it } from "vitest";
import { checkCard, COST_NO_QUOTE, COST_UNKNOWN, matchCard } from "./match.js";
import type { Card, CardAgentState, MarketState } from "./schemas.js";

const T = "0x00000000000000000000000000000000000000aa";
const NOW = "2026-12-13T12:00:00.000Z";
const NO_QUOTE = "No sell price for this stock right now, so the card waits.";
const UNKNOWN = "Alter doesn't know what you paid for this stock, so this card can't sell.";

const costCard = (costChangePct: number): Card =>
  ({
    id: "00000000-0000-4000-8000-000000000001",
    sourceText: "x",
    status: "armed",
    conditions: { costChangePct, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
    action: { side: "sell", tokenOut: T, sellPct: 25 },
  }) as unknown as Card;
const market: MarketState = { now: NOW, prices: [] };
const agent = (o: Record<string, unknown>): CardAgentState => ({ lastTradeAt: null, exposurePct: 10, avgCostEth: 0.001, latched: false, ...o }) as CardAgentState;
const cost = (pct: number, o: Record<string, unknown>) => checkCard(costCard(pct), market, agent(o))[0]!;

describe("costCheck", () => {
  it("cost card passes at the quote line and not 1% short (take profit)", () => {
    const line = 0.001 * 1.04;
    const at = cost(4, { quoteEthPerToken: line });
    expect(at).toMatchObject({ name: "cost_change", pass: true });
    expect(at.detail).toBe(
      "A sale now brings 0.00104 ETH a token, 4% above your average buy price of 0.001 ETH; the card sells at 0.00104 ETH a token or more (4% above).",
    );
    expect(cost(4, { quoteEthPerToken: line * 0.99 })).toMatchObject({ name: "cost_change", pass: false });
    expect(cost(4, { quoteEthPerToken: line * 1.01 }).pass).toBe(true);
  });

  it("cost card passes at the quote line and not 1% short (stop loss)", () => {
    const line = 0.001 * 0.94;
    const at = cost(-6, { quoteEthPerToken: line });
    expect(at).toMatchObject({ name: "cost_change", pass: true });
    expect(at.detail).toBe(
      "A sale now brings 0.00094 ETH a token, 6% below your average buy price of 0.001 ETH; the card sells at 0.00094 ETH a token or less (6% below).",
    );
    expect(cost(-6, { quoteEthPerToken: line * 1.01 }).pass).toBe(false);
    expect(cost(-6, { quoteEthPerToken: line * 0.99 }).pass).toBe(true);
  });

  it("EXIT_EPS: exactly at the line passes", () => {
    // Worked a different way from the code's avg × (1 + pct/100): float error must not flip it.
    expect(cost(4, { quoteEthPerToken: 0.00104 }).pass).toBe(true);
    expect(cost(4, { quoteEthPerToken: 0.00104 * (1 - 1e-10) }).pass).toBe(true);
    expect(cost(-6, { quoteEthPerToken: 0.00094 }).pass).toBe(true);
    expect(cost(-6, { quoteEthPerToken: 0.00094 * (1 + 1e-10) }).pass).toBe(true);
    expect(cost(4, { quoteEthPerToken: 0.00104 * (1 - 1e-6) }).pass).toBe(false);
  });

  it("latched card never passes and says when it re-arms", () => {
    const tp = cost(4, { latched: true, quoteEthPerToken: 0.002 });
    expect(tp).toMatchObject({ name: "cost_change", pass: false });
    expect(tp.detail).toBe("This card already sold at its line. It sells again only after the price goes back under 0.00104 ETH and crosses it again.");
    const sl = cost(-6, { latched: true, quoteEthPerToken: 0.0005 });
    expect(sl.pass).toBe(false);
    expect(sl.detail).toBe("This card already sold at its line. It sells again only after the price goes back over 0.00094 ETH and crosses it again.");
  });

  it("the latched words use clearEth when given", () => {
    // §3.4 worked case: the stored clear line 0.0010348 sits under the 0.00104 line.
    const tp = cost(4, { latched: true, clearEth: 0.0010348, quoteEthPerToken: 0.0010355 });
    expect(tp).toMatchObject({ name: "cost_change", pass: false });
    expect(tp.detail).toBe("This card already sold at its line. It sells again only after the price goes back under 0.00103 ETH and crosses it again.");
  });

  it("null or 0 quote → COST_NO_QUOTE", () => {
    expect(COST_NO_QUOTE).toBe(NO_QUOTE);
    for (const q of [null, 0, undefined, Number.NaN]) expect(cost(4, { quoteEthPerToken: q }), String(q)).toEqual({ name: "cost_change", pass: false, detail: NO_QUOTE });
  });

  it("null avg → COST_UNKNOWN", () => {
    expect(COST_UNKNOWN).toBe(UNKNOWN);
    for (const avg of [null, 0, undefined]) expect(cost(-6, { avgCostEth: avg, quoteEthPerToken: 0.0005 }), String(avg)).toEqual({ name: "cost_change", pass: false, detail: UNKNOWN });
  });

  it("checkCard order: cost_change, cooldown, exposure", () => {
    const r = checkCard(costCard(4), market, agent({ quoteEthPerToken: 0.002, lastTradeAt: "2026-12-13T11:58:00.000Z" }));
    expect(r.map((x) => x.name)).toEqual(["cost_change", "cooldown", "exposure"]);
    expect(r.map((x) => x.pass)).toEqual([true, false, true]);
    // matchCard is unchanged: every result must pass.
    expect(matchCard(costCard(4), market, agent({ quoteEthPerToken: 0.002 }))).toBe(true);
    expect(matchCard(costCard(4), market, agent({ quoteEthPerToken: 0.002, exposurePct: 0 }))).toBe(false);
  });
});

describe("window cards", () => {
  it("window cards unchanged", () => {
    const card: Card = {
      id: "00000000-0000-4000-8000-000000000002",
      sourceText: "x",
      status: "armed",
      conditions: { priceChangePct: -1, windowMin: 10, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
      action: { tokenOut: T, sizeAmount: 0.001 },
    };
    const m: MarketState = {
      now: NOW,
      prices: [
        { at: "2026-12-13T11:55:00.000Z", price: 1 },
        { at: "2026-12-13T12:00:00.000Z", price: 0.98 },
      ],
    };
    const r = checkCard(card, m, { lastTradeAt: null, exposurePct: 10 });
    expect(r).toEqual([
      { name: "price_change", pass: true, detail: "Price moved -2% in the last 10 min; the card wants a drop of 1% within 10 min." },
      { name: "cooldown", pass: true, detail: "The card has not fired before." },
      { name: "exposure", pass: true, detail: "The token is 10% of the wallet; the card stops at 50%." },
    ]);
    expect(checkCard(card, { now: NOW, prices: [] }, { lastTradeAt: null, exposurePct: 10 })[0]).toEqual({
      name: "price_change",
      pass: false,
      detail: "Not enough price history yet for a drop of 1% within 10 min.",
    });
  });
});
