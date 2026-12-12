// Acceptance tests, docs/exits/contract.md §9 stage 4 (exit-plan): §2.2 helpers and §2.10 exitPlan, exitEditIssues, exitNoneText.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  S_DUST,
  S_DUST_THIN_CHARTER,
  S_DUST_THIN_POOL,
  S_PLAN_CHARTER,
  S_PLAN_EVENTS,
  S_PLAN_POOL,
  S_SHARE_4,
  S_SMALL,
  S_SMALL_POOL,
  S_TINY,
  S_WD,
  SYM,
  T,
  T_UPPER,
} from "./__fixtures__/exits/synthetic.js";
import {
  exitBoundIssues,
  exitEditIssues,
  exitEventsFromRows,
  exitNoneText,
  exitPlan,
  formatEthPrice,
  formatTokenUnits,
  maxSellUnits,
  quoteSellEth,
  type ExitLeg,
  type ExitPlan,
  type ExitPlanInput,
  type ExitPlanResult,
} from "./exits.js";
import { checkCard } from "./match.js";
import type { Card } from "./schemas.js";

const F = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/exits/${name}`, import.meta.url)), "utf8"));

const input = (o: Partial<ExitPlanInput> = {}): ExitPlanInput => ({
  tokenId: T,
  tokenSymbol: SYM,
  decimals: 0,
  events: S_PLAN_EVENTS,
  balance: 1000n,
  move: null,
  pool: S_PLAN_POOL,
  charter: S_PLAN_CHARTER,
  ...o,
});
const planOf = (r: ExitPlanResult): ExitPlan => {
  if (r.plan === null) throw new Error(`expected a plan, got ${r.code}: ${r.reason}`);
  return r.plan;
};
const leg = (p: ExitPlan, name: "take_profit" | "stop_loss"): ExitLeg => {
  const l = p.legs.find((x) => x.leg === name);
  if (!l) throw new Error(`no ${name} leg`);
  return l;
};
const small = (events = S_SMALL, balance = 100_000n): ExitPlanInput =>
  input({ decimals: 8, events, balance, pool: S_SMALL_POOL, charter: null });

// Texts of §2.10, exact.
const TP_S_PLAN = "Sell 25% of your tTEST when it is 4% above your average buy price (0.00104 ETH a token after fees).";
const SL_S_PLAN = "Sell 25% of your tTEST when it is 6% below your average buy price (0.00094 ETH a token after fees).";
const BASIS_DEFAULT = "There are too few tTEST prices to measure its typical move, so these are Alter's defaults: 4% and 6%.";
const SHARE_DEFAULT = "You haven't sold tTEST from this vault, so each sale is 25%.";
const DUST = "What would be left after this sale is worth under 0.00005 ETH, so it sells 100%.";
const TOO_SMALL = (l: string) => `Your whole tTEST holding is worth under 0.00005 ETH at the ${l} line, so there is no ${l}.`;
const TOO_THIN = (l: string) => `tTEST's market is too thin to sell the smallest trade within your slippage limit, so there is no ${l}.`;

describe("§2.2 helpers", () => {
  it("formatEthPrice gives 3 significant figures, never exponent form", () => {
    expect(formatEthPrice(7.552116)).toBe("7.55");
    expect(formatEthPrice(0.00001071)).toBe("0.0000107");
    expect(formatEthPrice(0.00104)).toBe("0.00104");
  });
  it("formatEthPrice trims trailing zeros (0.26, 0.000042)", () => {
    expect(formatEthPrice(0.26)).toBe("0.26");
    expect(formatEthPrice(0.000042)).toBe("0.000042");
    expect(formatEthPrice(2)).toBe("2");
  });
  it("formatTokenUnits trims trailing zeros", () => {
    expect(formatTokenUnits(1152231n, 8)).toBe("0.01152231");
    expect(formatTokenUnits(100_000_000n, 8)).toBe("1");
    expect(formatTokenUnits(1200n, 0)).toBe("1200");
  });
  it("quoteSellEth and maxSellUnits follow the pool maths", () => {
    expect(quoteSellEth(250, S_PLAN_POOL)).toBeCloseTo((0.997 * 250 * 100) / (100_000 + 0.997 * 250), 12);
    expect(maxSellUnits(S_PLAN_POOL, 50)).toBeCloseTo((100_000 * (0.997 / 0.995 - 1)) / 0.997, 6);
    expect(maxSellUnits(S_PLAN_POOL, 30)).toBe(0);
    expect(maxSellUnits(S_PLAN_POOL, 20)).toBe(0);
  });
});

describe("exitPlan on S-PLAN", () => {
  it("S-PLAN: lines, sale ETH, share 25 default, stop_loss first", () => {
    const p = planOf(exitPlan(input()));
    expect(p).toMatchObject({
      tokenId: T,
      tokenSymbol: SYM,
      decimals: 0,
      heldUnits: "1000",
      knownUnits: "1000",
      unknownCostUnits: "0",
      basis: "default",
      move: null,
      floorPct: 1.8,
      usualSell: null,
      dropped: [],
      pastLine: null,
      lastBuy: { block: "1", logIndex: 0 },
    });
    expect(p.avgCostEth).toBeCloseTo(0.001, 15);
    expect(p.priceEth).toBeCloseTo(0.001, 15);
    expect(p.vsCostPct).toBe(0);
    expect(p.legs.map((l) => l.leg)).toEqual(["stop_loss", "take_profit"]);

    const tp = leg(p, "take_profit");
    expect(tp).toMatchObject({ linePct: 4, sellPct: 25, minSellPct: 1, shareFrom: "default", adjusted: null, sellUnits: "250", asks: false, pastLine: false });
    expect(tp.lineEth).toBeCloseTo(0.00104, 12);
    expect(tp.saleEth).toBeCloseTo(0.26, 12);
    expect(tp.quoteEthPerToken).toBeCloseTo(0.00099452, 8);
    expect(tp.sentence).toBe(TP_S_PLAN);
    expect(tp.notes).toEqual([]);

    const sl = leg(p, "stop_loss");
    expect(sl).toMatchObject({ linePct: -6, sellPct: 25, minSellPct: 1, shareFrom: "default", adjusted: null, sellUnits: "250", asks: false, pastLine: false });
    expect(sl.lineEth).toBeCloseTo(0.00094, 12);
    expect(sl.saleEth).toBeCloseTo(0.235, 12);
    expect(sl.sentence).toBe(SL_S_PLAN);

    expect(p.notes).toEqual([BASIS_DEFAULT, SHARE_DEFAULT]);
    expect(p.sentence).toBe([SL_S_PLAN, TP_S_PLAN, BASIS_DEFAULT, SHARE_DEFAULT].join(" "));
  });

  it("each leg carries the card it arms", () => {
    const p = planOf(exitPlan(input()));
    expect(leg(p, "stop_loss").card).toEqual({
      sourceText:
        "Suggested by Alter: When tTEST sells for 6% or more below your average buy price, sell 25% of the tTEST held, at most once every 5 minutes, once each time the price crosses that line.",
      conditions: { costChangePct: -6, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: T, sellPct: 25 },
      exit: { leg: "stop_loss" },
    });
    expect(leg(p, "take_profit").card.conditions).toEqual({ costChangePct: 4, minMinutesSinceLastTrade: 5, maxExposurePct: 0 });
  });

  it("S-PLAN: a buy alone never triggers the take profit", () => {
    // Spot 0.001042 is over the 0.00104 line; what a sale of 250 would bring (0.0010363 a token) is under it.
    const p = planOf(exitPlan(input({ pool: { ethReserve: 104.2, tokenReserve: 100_000 } })));
    const tp = leg(p, "take_profit");
    expect(p.priceEth).toBeGreaterThanOrEqual(tp.lineEth);
    expect(tp.quoteEthPerToken).toBeCloseTo(0.0010363, 7);
    expect(tp.pastLine).toBe(false);
    expect(p.pastLine).toBeNull();
    const card = { id: "00000000-0000-4000-8000-000000000001", status: "armed", sourceText: tp.card.sourceText, conditions: tp.card.conditions, action: tp.card.action } as Card;
    const agent = { lastTradeAt: null, exposurePct: 50, avgCostEth: p.avgCostEth, quoteEthPerToken: tp.quoteEthPerToken, latched: false };
    const cost = checkCard(card, { now: "2026-12-13T00:00:00.000Z", prices: [] }, agent as never)[0]!;
    expect(cost.name).toBe("cost_change");
    expect(cost.pass).toBe(false);
  });

  it("pastLine stop loss with pool {93, 100000}, note says 7.5% below and 25% at once", () => {
    const p = planOf(exitPlan(input({ pool: { ethReserve: 93, tokenReserve: 100_000 } })));
    const sl = leg(p, "stop_loss");
    expect(sl.pastLine).toBe(true);
    expect(leg(p, "take_profit").pastLine).toBe(false);
    expect(p.pastLine).toBe("stop_loss");
    expect(sl.notes).toContain("tTEST is already 7.5% below what you paid: arming the stop loss sells 25% at once.");
    expect(p.vsCostPct).toBe(-7);
  });

  it("pastLine take profit with pool {110, 100000}", () => {
    const p = planOf(exitPlan(input({ pool: { ethReserve: 110, tokenReserve: 100_000 } })));
    expect(p.pastLine).toBe("take_profit");
    expect(leg(p, "take_profit").notes).toContain("tTEST is already 9.4% above what you paid: arming the take profit sells 25% at once.");
  });

  it("per-trade limit 0.25 → take profit asks, stop loss doesn't, note text", () => {
    const p = planOf(exitPlan(input({ charter: { ...S_PLAN_CHARTER, maxTradeAmount: 0.25 } })));
    const tp = leg(p, "take_profit");
    const sl = leg(p, "stop_loss");
    expect(tp.asks).toBe(true);
    expect(sl.asks).toBe(false);
    expect(tp.notes).toContain("This sale is about 0.26 ETH, over your per-trade limit of 0.25 ETH, so Alter will ask you before it sells.");
    expect(sl.notes).toEqual([]);
  });

  it("slippage 50 bps caps the share to 20 with the note", () => {
    const p = planOf(exitPlan(input({ charter: { ...S_PLAN_CHARTER, maxSlippageBps: 50 } })));
    expect(p.floorPct).toBe(1.3);
    for (const l of p.legs) {
      expect(l).toMatchObject({ sellPct: 20, adjusted: "slippage", sellUnits: "200" });
      expect(l.notes).toContain("Selling 25% at once would cost more than your Charter's 0.5% slippage limit, so this sale is 20%.");
    }
  });

  it("slippage 30 bps drops both legs → no_legs too thin", () => {
    const r = exitPlan(input({ charter: { ...S_PLAN_CHARTER, maxSlippageBps: 30 } }));
    expect(r).toEqual({ plan: null, code: "no_legs", reason: [TOO_THIN("stop loss"), TOO_THIN("take profit")].join(" ") });
  });
});

describe("exitPlan floor, dust and tiny holdings", () => {
  it("S-SMALL floor raise 37 and 41 with the note", () => {
    const p = planOf(exitPlan(small()));
    expect(p.floorPct).toBe(1);
    expect(p.avgCostEth).toBeCloseTo(0.13, 12);
    const tp = leg(p, "take_profit");
    const sl = leg(p, "stop_loss");
    expect(tp).toMatchObject({ sellPct: 37, adjusted: "floor", sellUnits: "37000", minSellPct: 37 });
    expect(sl).toMatchObject({ sellPct: 41, adjusted: "floor", sellUnits: "41000", minSellPct: 41 });
    expect(tp.notes).toContain("25% of your tTEST is worth under 0.00005 ETH, the smallest trade, so this sale is 37%.");
    expect(sl.notes).toContain("25% of your tTEST is worth under 0.00005 ETH, the smallest trade, so this sale is 41%.");
  });

  it("S-DUST sells 100% with the dust note", () => {
    const p = planOf(exitPlan(small(S_DUST, 60_000n)));
    for (const l of p.legs) {
      expect(l).toMatchObject({ sellPct: 100, adjusted: "all", sellUnits: "60000" });
      expect(l.notes).toContain(DUST);
    }
  });

  it("S-DUST-THIN: dust over the slippage cap keeps the floor share with the dust-kept note", () => {
    const p = planOf(exitPlan(input({ decimals: 8, events: S_DUST, balance: 60_000n, pool: S_DUST_THIN_POOL, charter: S_DUST_THIN_CHARTER })));
    // maxSellUnits is 82.7% of the holding: the floor shares fit, 100% does not.
    expect(maxSellUnits(S_DUST_THIN_POOL, 100) / 0.0006).toBeCloseTo(0.8274, 4);
    const tp = leg(p, "take_profit");
    const sl = leg(p, "stop_loss");
    expect(tp).toMatchObject({ sellPct: 62, adjusted: "floor", sellUnits: "37200", pastLine: false });
    expect(sl).toMatchObject({ sellPct: 69, adjusted: "floor", sellUnits: "41400", pastLine: false });
    const kept = (s: number) =>
      `What would be left after this sale is worth under 0.00005 ETH, but selling all of it would cost more than your Charter's 1% slippage limit, so this sale is ${s}% and the rest stays in your vault.`;
    expect(tp.notes).toEqual(["25% of your tTEST is worth under 0.00005 ETH, the smallest trade, so this sale is 62%.", kept(62)]);
    expect(sl.notes).toEqual(["25% of your tTEST is worth under 0.00005 ETH, the smallest trade, so this sale is 69%.", kept(69)]);
    expect(p.dropped).toEqual([]);
    for (const l of p.legs) expect(l.notes).not.toContain(DUST);
  });

  it("S-TINY no_legs with both reasons", () => {
    const r = exitPlan(small(S_TINY, 30_000n));
    expect(r).toEqual({ plan: null, code: "no_legs", reason: [TOO_SMALL("stop loss"), TOO_SMALL("take profit")].join(" ") });
  });
});

describe("exitPlan refusals", () => {
  it("banned (any case) → banned with its text", () => {
    const text = "Your Charter bans tTEST, so Alter offers no exit plan for it.";
    expect(exitPlan(input({ charter: { ...S_PLAN_CHARTER, bannedTokens: [T_UPPER] } }))).toEqual({ plan: null, code: "banned", reason: text });
    expect(exitNoneText("banned", { symbol: SYM, decimals: 0 })).toBe(text);
  });

  it("missing_units and unknown_cost texts", () => {
    expect(exitPlan(input({ events: S_WD, balance: 1n }))).toEqual({
      plan: null,
      code: "missing_units",
      reason: "Not selling tTEST: the vault holds 1 but its trades add up to 2. Some tTEST left the vault in a way Alter can't see, so it can't tell what you paid.",
    });
    expect(exitPlan(input({ events: S_WD, balance: 5n }))).toEqual({
      plan: null,
      code: "unknown_cost",
      reason: "Not selling tTEST: only 2 of your 5 tTEST came from Alter's trades, so what you paid is unknown.",
    });
  });

  it("exitNoneText cost_pending", () => {
    expect(exitNoneText("cost_pending", { symbol: SYM, decimals: 0 })).toBe(
      "Alter is still reading this vault's past withdrawals, so it can't tell yet what you paid for tTEST. Try again in a minute.",
    );
  });

  it("no holding → no_holding", () => {
    expect(exitPlan(input({ balance: 0n }))).toEqual({ plan: null, code: "no_holding", reason: "You hold no tTEST." });
  });

  it("pool 0 → no_price", () => {
    const text = "Alter can't read a price for tTEST right now.";
    expect(exitPlan(input({ pool: { ethReserve: 0, tokenReserve: 100_000 } }))).toEqual({ plan: null, code: "no_price", reason: text });
    expect(exitPlan(input({ pool: { ethReserve: 100, tokenReserve: Number.NaN } }))).toEqual({ plan: null, code: "no_price", reason: text });
  });

  it("charter null skips the banned, slippage and per-trade steps", () => {
    const p = planOf(exitPlan(input({ charter: null })));
    expect(p.floorPct).toBe(1);
    expect(p.legs.every((l) => l.asks === false && l.adjusted === null)).toBe(true);
  });
});

describe("exitPlan notes and options", () => {
  it("unknown-cost note and sells sized from the balance (25% of 1200 = 300)", () => {
    const p = planOf(exitPlan(input({ balance: 1200n })));
    expect(p).toMatchObject({ heldUnits: "1200", knownUnits: "1000", unknownCostUnits: "200" });
    expect(p.avgCostEth).toBeCloseTo(0.001, 15);
    expect(p.notes[0]).toBe("200 of your 1200 tTEST came in from outside trades; the average buy price counts only the other 1000.");
    expect(p.notes).toEqual([p.notes[0], BASIS_DEFAULT, SHARE_DEFAULT]);
    for (const l of p.legs) expect(l.sellUnits).toBe("300");
  });

  it("usual share note vs default share note", () => {
    const usual = planOf(exitPlan(input({ events: S_SHARE_4, balance: 500n })));
    expect(usual.usualSell).toEqual({ pct: 30, sells: 2 });
    expect(usual.avgCostEth).toBeCloseTo(0.001, 15);
    for (const l of usual.legs) expect(l).toMatchObject({ sellPct: 30, shareFrom: "usual", sellUnits: "150" });
    expect(usual.notes).toContain("You usually sell 30% of your tTEST (median of 2 sells).");
    expect(usual.notes).not.toContain(SHARE_DEFAULT);
    expect(planOf(exitPlan(input())).notes).toContain(SHARE_DEFAULT);
  });

  it("measured vs default basis note", () => {
    const m = planOf(exitPlan(input({ move: { medianPct: 2, windows: 6, from: "2026-01-01T00:10:00.000Z", to: "2026-01-01T20:30:00.000Z" } })));
    expect(m.basis).toBe("measured");
    expect(m.notes[0]).toBe("X and Y come from tTEST's typical 4-hour move by other traders: 2% over 6 windows of prices. Past prices, not a forecast.");
    expect(leg(m, "take_profit").linePct).toBe(2);
    expect(leg(m, "stop_loss").linePct).toBe(-3);
    expect(planOf(exitPlan(input())).notes[0]).toBe(BASIS_DEFAULT);
  });

  it("legs param gives only the missing leg", () => {
    const p = planOf(exitPlan(input({ legs: ["take_profit"] })));
    expect(p.legs.map((l) => l.leg)).toEqual(["take_profit"]);
    expect(p.sentence).toBe([TP_S_PLAN, BASIS_DEFAULT, SHARE_DEFAULT].join(" "));
  });

  it("edits replace X, Y and share (shareFrom \"edit\")", () => {
    const p = planOf(exitPlan(input({ edits: { takeProfitPct: 10, stopLossPct: 8, sellPct: 40 } })));
    const tp = leg(p, "take_profit");
    const sl = leg(p, "stop_loss");
    expect(tp).toMatchObject({ linePct: 10, sellPct: 40, shareFrom: "edit", sellUnits: "400" });
    expect(tp.lineEth).toBeCloseTo(0.0011, 12);
    expect(sl).toMatchObject({ linePct: -8, sellPct: 40, shareFrom: "edit", sellUnits: "400" });
    expect(sl.lineEth).toBeCloseTo(0.00092, 12);
  });
});

describe("exitBoundIssues", () => {
  const TP_LOW = "Take profit must be at least 1.8% above what you paid: below that, the fees and slippage eat the gain.";
  const SL = "Stop loss must be between 2% and 50% below what you paid.";
  const SHARE = "The share to sell must be a whole number from 1% to 100%.";
  it("needs no plan: only the floor", () => {
    expect(exitBoundIssues({ takeProfitPct: 1.5 }, 1.8)).toEqual([TP_LOW]);
    expect(exitBoundIssues({ takeProfitPct: 1.5 }, 1)).toEqual([]);
    expect(exitBoundIssues({ takeProfitPct: 201 }, 1.8)).toEqual(["Take profit can be at most 200% above what you paid."]);
    expect(exitBoundIssues({ stopLossPct: 1.9 }, 1.8)).toEqual([SL]);
    expect(exitBoundIssues({ stopLossPct: 51 }, 1.8)).toEqual([SL]);
    for (const sellPct of [30.5, 0, 101]) expect(exitBoundIssues({ sellPct }, 1.8), String(sellPct)).toEqual([SHARE]);
  });
  it("lists every broken bound, in the order take profit, stop loss, share", () => {
    expect(exitBoundIssues({ sellPct: 0, stopLossPct: 60, takeProfitPct: 1 }, 1.8)).toEqual([TP_LOW, SL, SHARE]);
  });
  it("no edits or edits inside every bound give no issue", () => {
    expect(exitBoundIssues(undefined, 1.8)).toEqual([]);
    expect(exitBoundIssues({}, 1.8)).toEqual([]);
    expect(exitBoundIssues({ takeProfitPct: 1.8, stopLossPct: 2, sellPct: 100 }, 1.8)).toEqual([]);
    expect(exitBoundIssues({ takeProfitPct: 200, stopLossPct: 50, sellPct: 1 }, 1.8)).toEqual([]);
  });
});

describe("exitEditIssues", () => {
  const plan = () => planOf(exitPlan(input()));
  const both = ["take_profit", "stop_loss"] as const;

  it("take profit under the floor", () => {
    expect(exitEditIssues({ takeProfitPct: 1.5 }, plan(), [...both])).toEqual([
      "Take profit must be at least 1.8% above what you paid: below that, the fees and slippage eat the gain.",
    ]);
  });
  it("take profit over 200", () => {
    expect(exitEditIssues({ takeProfitPct: 201 }, plan(), [...both])).toEqual(["Take profit can be at most 200% above what you paid."]);
  });
  it("stop loss outside 2–50", () => {
    const msg = "Stop loss must be between 2% and 50% below what you paid.";
    expect(exitEditIssues({ stopLossPct: 1.9 }, plan(), [...both])).toEqual([msg]);
    expect(exitEditIssues({ stopLossPct: 51 }, plan(), [...both])).toEqual([msg]);
  });
  it("share not a whole number 1–100, including sellPct 30.5", () => {
    const msg = "The share to sell must be a whole number from 1% to 100%.";
    for (const sellPct of [30.5, 0, 101]) expect(exitEditIssues({ sellPct }, plan(), [...both]), String(sellPct)).toEqual([msg]);
  });
  it("an edit for a leg not being armed", () => {
    expect(exitEditIssues({ stopLossPct: 8 }, plan(), ["take_profit"])).toEqual(["stopLossPct changes the stop loss, which you are not arming."]);
    expect(exitEditIssues({ takeProfitPct: 10 }, plan(), ["stop_loss"])).toEqual(["takeProfitPct changes the take profit, which you are not arming."]);
  });
  it("below minSellPct", () => {
    const p = planOf(exitPlan(small()));
    expect(exitEditIssues({ sellPct: 10 }, p, ["take_profit"])).toEqual([
      "Selling 10% of your tTEST is about 0.0000135 ETH, under the 0.00005 ETH smallest sale. Pick at least 37%.",
    ]);
  });
  it("both legs below their minSellPct: one message each, stop loss first", () => {
    const p = planOf(exitPlan(small()));
    expect(exitEditIssues({ sellPct: 10 }, p, ["take_profit", "stop_loss"])).toEqual([
      "Selling 10% of your tTEST is about 0.0000122 ETH, under the 0.00005 ETH smallest sale. Pick at least 41%.",
      "Selling 10% of your tTEST is about 0.0000135 ETH, under the 0.00005 ETH smallest sale. Pick at least 37%.",
    ]);
    // Between the two minimums: only the stop loss is broken.
    expect(exitEditIssues({ sellPct: 39 }, p, ["take_profit", "stop_loss"])).toEqual([
      "Selling 39% of your tTEST is about 0.0000477 ETH, under the 0.00005 ETH smallest sale. Pick at least 41%.",
    ]);
  });
  it("edits inside every bound give no issue", () => {
    expect(exitEditIssues(undefined, plan(), [...both])).toEqual([]);
    expect(exitEditIssues({}, plan(), [...both])).toEqual([]);
    expect(exitEditIssues({ takeProfitPct: 1.8, stopLossPct: 2, sellPct: 100 }, plan(), [...both])).toEqual([]);
    expect(exitEditIssues({ takeProfitPct: 200, stopLossPct: 50, sellPct: 1 }, plan(), [...both])).toEqual([]);
  });
});

describe("real tAAPL", () => {
  it("real tAAPL plan: avg 7.55, share 25 from 6 sells, usual-share note exact", () => {
    const tokens = F("tokens.json").tokens;
    const balances = F("balances.json").tokens;
    const events = exitEventsFromRows(F("vault-1dcb-events.json"));
    const p = planOf(
      exitPlan({
        tokenId: tokens.tAAPL.address,
        tokenSymbol: "tAAPL",
        decimals: 8,
        events,
        balance: BigInt(balances.tAAPL),
        move: null,
        pool: { ethReserve: 7.552116674738931, tokenReserve: 1 },
        charter: null,
      }),
    );
    expect(p.heldUnits).toBe("1152231");
    expect(p.unknownCostUnits).toBe("0");
    expect(p.avgCostEth).toBeCloseTo(7.552116674738931, 9);
    expect(p.vsCostPct).toBe(0);
    expect(p.usualSell).toEqual({ pct: 25, sells: 6 });
    for (const l of p.legs) expect(l).toMatchObject({ sellPct: 25, shareFrom: "usual" });
    expect(p.notes).toContain("You usually sell 25% of your tAAPL (median of 6 sells).");
    expect(leg(p, "take_profit").sentence).toBe("Sell 25% of your tAAPL when it is 4% above your average buy price (7.85 ETH a token after fees).");
    expect(p.pastLine).toBeNull();
  });
});
