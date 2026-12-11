import { describe, expect, it } from "vitest";
import { CardActionSchema, checkCard, matchCard, priceChangePct, renderCard, type Card, type CardAgentState, type MarketState } from "./index.js";

const NOW = "2026-12-05T12:00:00.000Z";
const minutesAgo = (m: number) => new Date(Date.parse(NOW) - m * 60_000).toISOString();

const card: Card = {
  id: "22222222-2222-4222-8222-222222222222",
  sourceText: "buy the dip",
  conditions: { priceChangePct: -2, windowMin: 10, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
  action: { tokenOut: "0x0000000000000000000000000000000000120f46", sizeAmount: 1 },
  status: "armed",
};

/** Prices as [minutesAgo, price]. */
const market = (...points: [number, number][]): MarketState => ({
  now: NOW,
  prices: points.map(([m, price]) => ({ at: minutesAgo(m), price })),
});
const fresh: CardAgentState = { lastTradeAt: null, exposurePct: 0 };
const dropped3 = market([8, 100], [4, 99], [0, 97]);

interface Row {
  name: string;
  card?: Partial<Card>;
  conditions?: Partial<Card["conditions"]>;
  market?: MarketState;
  agent?: Partial<CardAgentState>;
  match: boolean;
  /** The condition expected to fail, when one does. */
  fails?: "price_change" | "cooldown" | "exposure";
}

const table: Row[] = [
  // price change over the window
  { name: "drop larger than the threshold", match: true },
  { name: "drop exactly at the threshold", market: market([8, 100], [0, 98]), match: true },
  { name: "drop smaller than the threshold", market: market([8, 100], [0, 99]), match: false, fails: "price_change" },
  { name: "price rose, card wants a drop", market: market([8, 100], [0, 105]), match: false, fails: "price_change" },
  { name: "the drop happened before the window", market: market([30, 100], [9, 97], [0, 97]), match: false, fails: "price_change" },
  { name: "only one price in the window", market: market([30, 100], [0, 90]), match: false, fails: "price_change" },
  { name: "no price history", market: market(), match: false, fails: "price_change" },
  { name: "prices out of order still work", market: market([0, 97], [8, 100], [4, 99]), match: true },
  { name: "rise card, rise above the threshold", conditions: { priceChangePct: 2 }, market: market([8, 100], [0, 103]), match: true },
  { name: "rise card, rise below the threshold", conditions: { priceChangePct: 2 }, market: market([8, 100], [0, 101]), match: false, fails: "price_change" },
  { name: "rise card, price fell", conditions: { priceChangePct: 2 }, match: false, fails: "price_change" },

  // minutes since the card last fired
  { name: "never fired before", agent: { lastTradeAt: null }, match: true },
  { name: "fired longer ago than the wait", agent: { lastTradeAt: minutesAgo(6) }, match: true },
  { name: "fired exactly the wait ago", agent: { lastTradeAt: minutesAgo(5) }, match: true },
  { name: "fired too recently", agent: { lastTradeAt: minutesAgo(2) }, match: false, fails: "cooldown" },
  { name: "no wait configured", conditions: { minMinutesSinceLastTrade: 0 }, agent: { lastTradeAt: minutesAgo(0) }, match: true },

  // exposure to the token
  { name: "exposure below the maximum", agent: { exposurePct: 49.9 }, match: true },
  { name: "exposure at the maximum", agent: { exposurePct: 50 }, match: false, fails: "exposure" },
  { name: "exposure above the maximum", agent: { exposurePct: 80 }, match: false, fails: "exposure" },

  // status
  { name: "a draft card never matches", card: { status: "draft" }, match: false },
  { name: "a paused card never matches", card: { status: "paused" }, match: false },
];

describe("matchCard", () => {
  it.each(table)("$name -> $match", (row) => {
    const c: Card = { ...card, ...row.card, conditions: { ...card.conditions, ...row.conditions } };
    const m = row.market ?? dropped3;
    const a = { ...fresh, ...row.agent };
    expect(matchCard(c, m, a)).toBe(row.match);
    const failing = checkCard(c, m, a).filter((r) => !r.pass).map((r) => r.name);
    expect(failing).toEqual(row.fails ? [row.fails] : []);
  });
});

describe("priceChangePct", () => {
  it("measures from the oldest price inside the window to the newest", () => {
    expect(priceChangePct(market([20, 50], [8, 100], [0, 97]), 10)).toBeCloseTo(-3);
    expect(priceChangePct(market([20, 50], [8, 100], [0, 97]), 30)).toBeCloseTo(94);
  });
  it("is null without two prices in the window", () => {
    expect(priceChangePct(market([0, 97]), 10)).toBeNull();
  });
});

describe("renderCard", () => {
  it("renders a drop card as one sentence", () => {
    expect(renderCard(card, "SAUCE")).toBe(
      "When SAUCE falls 2% or more within 10 minutes, buy SAUCE with 1 ETH, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.",
    );
  });
  it("leaves out limits that do not bind", () => {
    const open = { ...card, conditions: { priceChangePct: 1.5, windowMin: 1, minMinutesSinceLastTrade: 0, maxExposurePct: 100 } };
    expect(renderCard(open)).toBe("When 0x0000000000000000000000000000000000120f46 rises 1.5% or more within 1 minute, buy 0x0000000000000000000000000000000000120f46 with 1 ETH.");
  });
});

describe("sell cards", () => {
  const sellCard = {
    id: "00000000-0000-4000-8000-000000000001",
    sourceText: "s",
    status: "armed" as const,
    conditions: { priceChangePct: 1, windowMin: 5, minMinutesSinceLastTrade: 5, maxExposurePct: 10 },
    action: { side: "sell" as const, tokenOut: "0x0000000000000000000000000000000000120f46", sellPct: 25 },
  };
  const market = { now: "2026-01-01T00:05:00.000Z", prices: [{ at: "2026-01-01T00:00:00.000Z", price: 1 }, { at: "2026-01-01T00:04:00.000Z", price: 1.02 }] };
  it("fire on a rise only while the token is above the floor", () => {
    expect(matchCard(sellCard, market, { lastTradeAt: null, exposurePct: 30 })).toBe(true);
    expect(matchCard(sellCard, market, { lastTradeAt: null, exposurePct: 10 })).toBe(false);
  });
  it("never fire with nothing held, even with no floor", () => {
    const noFloor = { ...sellCard, conditions: { ...sellCard.conditions, maxExposurePct: 0 } };
    expect(matchCard(noFloor, market, { lastTradeAt: null, exposurePct: 0 })).toBe(false);
    expect(checkCard(noFloor, market, { lastTradeAt: null, exposurePct: 0 }).find((r) => r.name === "exposure")!.detail).toMatch(/nothing to sell/);
  });
  it("read as a sentence", () => {
    expect(renderCard(sellCard, "SAUCE")).toBe(
      "When SAUCE rises 1% or more within 5 minutes, sell 25% of the SAUCE held, at most once every 5 minutes and only while SAUCE is over 10% of the wallet.",
    );
    expect(renderCard({ ...sellCard, conditions: { ...sellCard.conditions, maxExposurePct: 0 } }, "SAUCE")).toBe(
      "When SAUCE rises 1% or more within 5 minutes, sell 25% of the SAUCE held, at most once every 5 minutes.",
    );
  });
  it("parse; a sell action takes no ETH size and a buy action no share", () => {
    expect(CardActionSchema.safeParse(sellCard.action).success).toBe(true);
    expect(CardActionSchema.safeParse({ ...sellCard.action, sizeAmount: 1 }).success).toBe(false);
    expect(CardActionSchema.safeParse({ tokenOut: "0x0000000000000000000000000000000000120f46", sizeAmount: 1, sellPct: 5 }).success).toBe(false);
    expect(CardActionSchema.safeParse({ ...sellCard.action, sellPct: 0 }).success).toBe(false);
    expect(CardActionSchema.safeParse({ ...sellCard.action, sellPct: 101 }).success).toBe(false);
  });
});
