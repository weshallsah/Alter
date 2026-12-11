import { describe, expect, it } from "vitest";
import { TOKEN_A, at, clearHabit, flatBuys, merge, mixedHistory, slowDipHistory } from "./__fixtures__/histories.js";
import { ReplayReportSchema, extractHabits, habitToCard, replayCard, type CardConditions } from "./index.js";

const clear = clearHabit();
const drafted = habitToCard(extractHabits(clear.trades, { [TOKEN_A]: clear.prices })[0]!);
// The habit's own wait (half its 4-minute gap); a real draft is floored at CARD_MIN_WAIT_MIN.
const draft = { ...drafted, conditions: { ...drafted.conditions, minMinutesSinceLastTrade: 2 } };
// draft: a drop of 0.48% within 1 minute, 2 ETH, wait 2 minutes
const withConditions = (c: Partial<CardConditions>) => ({ ...draft, conditions: { ...draft.conditions, ...c } });

describe("replayCard", () => {
  it("the draft card of the clear habit fires once per real buy", () => {
    const report = replayCard(draft, clear.prices, clear.trades);
    expect(report).toMatchObject({ fired: 12, coincided: 12, extra: 0, missed: 0, realTrades: 12, toleranceMin: 1 });
    // It fires at the dip itself, 20 seconds before each of the owner's buys.
    expect(report.fires).toEqual(clear.trades.map((t, i) => ({ at: at(i * 4), matchedTxId: t.txId })));
    expect(ReplayReportSchema.safeParse(report).success).toBe(true);
  });

  it("the floored draft (wait 5 minutes) skips every other dip", () => {
    expect(drafted.conditions.minMinutesSinceLastTrade).toBe(5);
    expect(replayCard(drafted, clear.prices, clear.trades)).toMatchObject({ fired: 6, coincided: 6, missed: 6 });
  });

  it("reports dips the owner skipped as extra and buys without a dip as missed", () => {
    const mixed = mixedHistory();
    const report = replayCard(draft, mixed.prices, mixed.trades);
    expect(report).toMatchObject({ fired: 14, coincided: 12, extra: 2, missed: 3, realTrades: 15 });
    expect(report.fires.filter((f) => !f.matchedTxId).map((f) => f.at)).toEqual([at(60), at(70)]);
  });

  it("respects the wait since the previous simulated fire", () => {
    // Dips come every 4 minutes; with a 10-minute wait the card fires at minutes 0, 12, 24 and 36.
    const report = replayCard(withConditions({ minMinutesSinceLastTrade: 10 }), clear.prices, clear.trades);
    expect(report).toMatchObject({ fired: 4, coincided: 4, extra: 0, missed: 8, realTrades: 12 });
    expect(report.fires.map((f) => f.at)).toEqual([at(0), at(12), at(24), at(36)]);
  });

  // The dip and the owner's own buy sit in one window. The replay simulates no
  // trade, so the price point made by the owner's real buy is replayed too: the
  // dip is still in the window (the buy lifts the price only 0.05%), and with
  // no wait the card fires a second time there. That second fire has no buy
  // left to pair with and counts as extra. 11 of the 12 dips are deep enough
  // for it (the 0.5% one reads -0.45% after the buy). The draft card's wait of
  // half the median gap is what prevents this.
  it("with no wait, fires again at the owner's own buy while the dip is still in the window", () => {
    const report = replayCard(withConditions({ minMinutesSinceLastTrade: 0 }), clear.prices, clear.trades);
    expect(report).toMatchObject({ fired: 23, coincided: 12, extra: 11, missed: 0 });
  });

  // The other half of that edge: a 3-minute window over 4-minute cycles starts
  // between the previous buy and its recovery, so the next dip is measured
  // from the previous dip and reads as about 0%. Only the first dip fires.
  it("a window that starts inside the previous dip misses the next one", () => {
    const report = replayCard(withConditions({ windowMin: 3 }), clear.prices, clear.trades);
    expect(report).toMatchObject({ fired: 1, coincided: 1, extra: 0, missed: 11, toleranceMin: 3 });
  });

  it("a card that never fires misses every real buy", () => {
    const report = replayCard(withConditions({ priceChangePct: -5 }), clear.prices, clear.trades);
    expect(report).toEqual({ fired: 0, coincided: 0, extra: 0, missed: 12, realTrades: 12, toleranceMin: 1, fires: [] });
  });

  it("replays a slow dip with the longer window its habit chose", () => {
    const slow = slowDipHistory();
    const card = habitToCard(extractHabits(slow.trades, { [TOKEN_A]: slow.prices })[0]!);
    expect(card.conditions).toMatchObject({ priceChangePct: -0.36, windowMin: 5, minMinutesSinceLastTrade: 10 });
    expect(replayCard(card, slow.prices, slow.trades)).toMatchObject({ fired: 6, coincided: 6, extra: 0, missed: 0, toleranceMin: 5 });
  });

  it("pairs each real buy at most once and honours the tolerance", () => {
    // 0.1 minutes: the buys come 20 seconds after the dips, so nothing coincides.
    const tight = replayCard(draft, clear.prices, clear.trades, { toleranceMin: 0.1 });
    expect(tight).toMatchObject({ fired: 12, coincided: 0, extra: 12, missed: 12, toleranceMin: 0.1 });
    // 30 minutes: every fire could reach several buys, yet each buy is used once.
    const wide = replayCard(draft, clear.prices, clear.trades, { toleranceMin: 30 });
    expect(wide).toMatchObject({ fired: 12, coincided: 12, extra: 0, missed: 0 });
    expect(new Set(wide.fires.map((f) => f.matchedTxId)).size).toBe(12);
  });

  it("pairs a fire with the buy that followed it, never with an earlier buy", () => {
    // Two buys with no drop before them: one before the first dip, one between two dips.
    const flat = flatBuys([-3, 6.5]);
    const h = merge(clear, flat);
    const report = replayCard(draft, h.prices, h.trades, { toleranceMin: 5 });
    expect(report).toMatchObject({ fired: 12, coincided: 12, extra: 0, missed: 2, realTrades: 14 });
    // Every fire is paired with the dip buy 20 seconds after it; the two no-drop buys stay unpaired.
    expect(report.fires.map((f) => f.matchedTxId)).toEqual(clear.trades.map((t) => t.txId));
    for (const t of flat.trades) expect(report.fires.some((f) => f.matchedTxId === t.txId)).toBe(false);
  });

  it("a buy made before the fire does not coincide with it", () => {
    const early = clear.trades.map((t) => ({ ...t, ts: new Date(Date.parse(t.ts) - 40_000).toISOString() }));
    expect(replayCard(draft, clear.prices, early, { toleranceMin: 1 })).toMatchObject({ fired: 12, coincided: 0, extra: 12, missed: 12 });
  });

  it("limits fires and real buys to the period, using earlier prices for the first window", () => {
    const report = replayCard(draft, clear.prices, clear.trades, { from: at(8), to: at(21) });
    expect(report).toMatchObject({ fired: 4, coincided: 4, extra: 0, missed: 0, realTrades: 4 });
    expect(report.fires[0]!.at).toBe(at(8));
  });

  it("counts only buys of the card's token and ignores input order", () => {
    const other = clearHabit("0x00000000000000000000000000000000000b2ad5");
    const report = replayCard(draft, [...clear.prices].reverse(), [...other.trades, ...clear.trades].reverse());
    expect(report).toEqual(replayCard(draft, clear.prices, clear.trades));
  });

  it("reports counts only: no profit, loss or return anywhere", () => {
    const keys = (v: unknown): string[] =>
      v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...keys(x)]) : [];
    const report = replayCard(draft, clear.prices, clear.trades);
    expect(Object.keys(report).sort()).toEqual(["coincided", "extra", "fired", "fires", "missed", "realTrades", "toleranceMin"]);
    for (const key of [...keys(report), ...Object.keys(ReplayReportSchema.shape)]) expect(key).not.toMatch(/profit|loss|pnl|return/i);
  });
});

describe("replaying a sell card", () => {
  it("compares its fires with the owner's real sells, not buys", () => {
    const T = Date.parse("2026-01-01T00:00:00.000Z");
    const iso = (m: number) => new Date(T + m * 60_000).toISOString();
    const prices = [
      { at: iso(0), price: 1 },
      { at: iso(10), price: 1.02 },
      { at: iso(30), price: 1 },
    ];
    const trades = [
      { ts: iso(11), tokenIn: "0x0000000000000000000000000000000000120f46", tokenOut: "ETH", amountIn: 10, amountOut: 10.2, txId: "0xtx1-1.1" },
      { ts: iso(12), tokenIn: "ETH", tokenOut: "0x0000000000000000000000000000000000120f46", amountIn: 1, amountOut: 1, txId: "0xtx1-1.2" },
    ];
    const card = {
      conditions: { priceChangePct: 1, windowMin: 15, minMinutesSinceLastTrade: 60, maxExposurePct: 0 },
      action: { side: "sell" as const, tokenOut: "0x0000000000000000000000000000000000120f46", sellPct: 50 },
    };
    const r = replayCard(card, prices, trades);
    expect(r).toMatchObject({ fired: 1, coincided: 1, extra: 0, missed: 0, realTrades: 1 });
  });
});
