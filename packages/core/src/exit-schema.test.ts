// Acceptance tests, docs/exits/contract.md §9 stage 4 (exit-schema). Red until stage 4.
import { describe, expect, it } from "vitest";
import { AgentEventDetailSchemas, CardEvalOutcomeSchema } from "./agent-events.js";
import { canonicalJson } from "./canonical.js";
import { renderCard } from "./render.js";
import { replayCard } from "./replay.js";
import {
  CardConditionsSchema,
  CardInputSchema,
  CardSchema,
  cardTrigger,
  TRIGGER_BOTH,
  TRIGGER_COST_BUY,
  TRIGGER_HALF,
  TRIGGER_NONE,
} from "./schemas.js";
import { ruleKeyOf } from "./suggest.js";

const AAPL = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const ID = "00000000-0000-4000-8000-000000000001";

// The exact words of §2.1, so a renamed constant still fails here.
const NONE = "A card needs a trigger: a price move within a window, or a line against what you paid.";
const BOTH = "A card has one trigger: a price move within a window, or a line against what you paid, not both.";
const HALF = "A price-move card needs both the move and the window.";
const COST_BUY = "A line against what you paid can only sell.";

const wait = { minMinutesSinceLastTrade: 5, maxExposurePct: 0 };
const sell = { side: "sell" as const, tokenOut: AAPL, sellPct: 25 };
const buy = { tokenOut: AAPL, sizeAmount: 0.002 };
const card = (conditions: Record<string, unknown>, action: Record<string, unknown> = sell) => ({ id: ID, sourceText: "x", status: "draft", conditions, action });
const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? [] : r.error!.issues.map((i) => i.message));

describe("CardSchema trigger rule", () => {
  it("parses a stored window card unchanged", () => {
    const stored = card({ priceChangePct: -0.5, windowMin: 30, minMinutesSinceLastTrade: 10, maxExposurePct: 20 }, buy);
    const parsed = CardSchema.parse(stored);
    expect(parsed).toEqual(stored);
    expect(canonicalJson(parsed)).toBe(canonicalJson(stored));
  });

  it("parses a cost card on a sell", () => {
    const c = card({ costChangePct: 4, ...wait });
    expect(CardSchema.parse(c)).toEqual(c);
  });

  it("rejects no trigger with TRIGGER_NONE", () => {
    expect(TRIGGER_NONE).toBe(NONE);
    expect(messages(CardSchema.safeParse(card({ ...wait })))).toEqual([NONE]);
  });

  it("rejects both triggers with TRIGGER_BOTH", () => {
    expect(TRIGGER_BOTH).toBe(BOTH);
    expect(messages(CardSchema.safeParse(card({ priceChangePct: 1, windowMin: 30, costChangePct: 4, ...wait })))).toEqual([BOTH]);
  });

  it("rejects windowMin alone with TRIGGER_HALF", () => {
    expect(TRIGGER_HALF).toBe(HALF);
    expect(messages(CardSchema.safeParse(card({ windowMin: 30, ...wait })))).toEqual([HALF]);
    expect(messages(CardSchema.safeParse(card({ priceChangePct: 1, ...wait })))).toEqual([HALF]);
  });

  it("rejects a cost trigger on a buy with TRIGGER_COST_BUY", () => {
    expect(TRIGGER_COST_BUY).toBe(COST_BUY);
    expect(messages(CardSchema.safeParse(card({ costChangePct: -6, ...wait }, buy)))).toEqual([COST_BUY]);
  });

  it("rejects costChangePct 0, above 200, below −50", () => {
    expect(messages(CardSchema.safeParse(card({ costChangePct: 0, ...wait })))).toContain("must not be 0");
    expect(messages(CardSchema.safeParse(card({ costChangePct: 200.1, ...wait })))).toContain("A take profit can be at most 200% above what you paid.");
    expect(messages(CardSchema.safeParse(card({ costChangePct: -50.1, ...wait })))).toContain("A stop loss can be at most 50% below what you paid.");
    expect(CardSchema.safeParse(card({ costChangePct: 200, ...wait })).success).toBe(true);
    expect(CardSchema.safeParse(card({ costChangePct: -50, ...wait })).success).toBe(true);
  });

  it("CardInputSchema.extend().strict() keeps the trigger rule", async () => {
    const { z } = await import("zod");
    const Create = CardInputSchema.extend({ confirmed: z.boolean().optional() }).strict();
    const r = Create.safeParse({ sourceText: "x", conditions: { ...wait }, action: sell });
    expect(messages(r)).toEqual([NONE]);
    expect(Create.safeParse({ sourceText: "x", conditions: { costChangePct: 4, ...wait }, action: sell, confirmed: true }).success).toBe(true);
    expect(Create.safeParse({ sourceText: "x", conditions: { costChangePct: 4, ...wait }, action: sell, extra: 1 }).success).toBe(false);
  });

  it("CardConditionsSchema.partial() does not throw", () => {
    expect(() => CardConditionsSchema.partial()).not.toThrow();
    expect(CardConditionsSchema.partial().safeParse({ costChangePct: 4 }).success).toBe(true);
  });
});

describe("cardTrigger", () => {
  it("cardTrigger gives take_profit for +4 and stop_loss for −6", () => {
    expect(cardTrigger({ costChangePct: 4, ...wait } as never)).toEqual({ kind: "cost", costChangePct: 4, leg: "take_profit" });
    expect(cardTrigger({ costChangePct: -6, ...wait } as never)).toEqual({ kind: "cost", costChangePct: -6, leg: "stop_loss" });
    expect(cardTrigger({ priceChangePct: -0.5, windowMin: 30, ...wait })).toEqual({ kind: "window", priceChangePct: -0.5, windowMin: 30 });
    expect(() => cardTrigger({ ...wait } as never)).toThrow(NONE);
  });
});

describe("renderCard", () => {
  it("renderCard cost sentences, take profit and stop loss", () => {
    expect(renderCard({ conditions: { costChangePct: 4, ...wait } as never, action: sell }, "tAAPL")).toBe(
      "When tAAPL sells for 4% or more above your average buy price, sell 25% of the tAAPL held, at most once every 5 minutes, once each time the price crosses that line.",
    );
    expect(renderCard({ conditions: { costChangePct: -6, ...wait } as never, action: sell }, "tAAPL")).toBe(
      "When tAAPL sells for 6% or more below your average buy price, sell 25% of the tAAPL held, at most once every 5 minutes, once each time the price crosses that line.",
    );
  });

  it("renderCard window sentence unchanged", () => {
    // Captured from today's code before stage 4.
    expect(renderCard({ conditions: { priceChangePct: -0.5, windowMin: 30, minMinutesSinceLastTrade: 10, maxExposurePct: 20 }, action: buy }, "tAAPL")).toBe(
      "When tAAPL falls 0.5% or more within 30 minutes, buy tAAPL with 0.002 ETH, at most once every 10 minutes and only while tAAPL is under 20% of the wallet.",
    );
    expect(renderCard({ conditions: { priceChangePct: 1.5, windowMin: 60, ...wait }, action: sell }, "tAAPL")).toBe(
      "When tAAPL rises 1.5% or more within 60 minutes, sell 25% of the tAAPL held, at most once every 5 minutes.",
    );
  });
});

describe("replayCard", () => {
  it("replayCard throws for a cost card", () => {
    expect(() => replayCard({ conditions: { costChangePct: 4, ...wait } as never, action: sell }, [], [])).toThrow("A line against what you paid has no replay.");
  });
});

describe("ruleKeyOf", () => {
  it("ruleKeyOf is unchanged for a window card", () => {
    // Literal keys captured from today's code: dismissed ruleKeys depend on them.
    expect(ruleKeyOf({ conditions: { priceChangePct: -0.5, windowMin: 30, minMinutesSinceLastTrade: 10, maxExposurePct: 20 }, action: buy })).toBe(
      `${AAPL}|buy:0.002|-0.5|30|10|20`,
    );
    expect(ruleKeyOf({ conditions: { priceChangePct: 1.5, windowMin: 60, ...wait }, action: sell })).toBe(`${AAPL}|sell:25|1.5|60|5|0`);
  });

  it("ruleKeyOf differs for the two legs of one plan", () => {
    const tp = ruleKeyOf({ conditions: { costChangePct: 4, ...wait } as never, action: sell, exit: { leg: "take_profit" } } as never);
    const sl = ruleKeyOf({ conditions: { costChangePct: -6, ...wait } as never, action: sell, exit: { leg: "stop_loss" } } as never);
    expect(tp).toBe(`${AAPL}|sell:25|||5|0|cost:4|take_profit`);
    expect(sl).toBe(`${AAPL}|sell:25|||5|0|cost:-6|stop_loss`);
    // Without `exit`, the leg comes from the sign.
    expect(ruleKeyOf({ conditions: { costChangePct: 4, ...wait } as never, action: sell })).toBe(tp);
  });
});

describe("agent events", () => {
  it("card_eval with cost and note parses", () => {
    const detail = {
      tokenId: AAPL,
      outcome: "trigger",
      note: "your stop loss on TAAPL sold; buying is held until the price is back above your stop line",
      cost: { priceEth: 0.00104, avgCostEth: 0.001, linePct: 4, lineEth: 0.00104, latched: false, pass: true },
      cooldown: { pass: true, minutesSince: null, waitMin: 5 },
      exposure: { pct: 10, maxPct: 0, pass: true },
    };
    expect(AgentEventDetailSchemas.card_eval.parse(detail)).toEqual(detail);
    const unknown = { tokenId: AAPL, outcome: "cost_unknown", cost: { priceEth: null, avgCostEth: null, linePct: -6, lineEth: null, latched: false, pass: false } };
    expect(AgentEventDetailSchemas.card_eval.parse(unknown)).toEqual(unknown);
  });

  it("new outcomes parse", () => {
    for (const o of ["latched", "stop_loss_hold", "holding_mismatch", "cost_unknown", "exit_paused", "cost_pending", "no_price"]) {
      expect(CardEvalOutcomeSchema.safeParse(o).success, o).toBe(true);
    }
  });
});
