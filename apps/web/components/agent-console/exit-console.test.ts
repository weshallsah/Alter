// Acceptance tests, docs/exits/contract.md §9 stage 7 (agent console): §6 "Agent console" texts for cost cards.
// Red until stage 7 (sentence.ts cost branch, the new outcomes, model.ts costLines / costLineLabel).
import { describe, expect, it } from "vitest";
import { ACME, ev } from "./fixtures";
import * as model from "./model";
import { describeText, OUTCOME_LABEL, type SentenceContext } from "./sentence";

const ctx: SentenceContext = { symbolOf: (id) => (id === ACME ? "ACME" : undefined) };
const OTHER = "0x0000000000000000000000000000000000000b0b";
type Cost = { priceEth: number | null; avgCostEth: number | null; linePct: number; lineEth: number | null; latched: boolean; pass: boolean };
const costEval = (id: number, outcome: string, cost: Cost, cardId = "sl", tokenId = ACME) =>
  ev(id, "card_eval", { tokenId, outcome, cost } as never, { cardId, status: outcome === "trigger" ? "ok" : "skip" });
const SL = { avgCostEth: 0.00002, linePct: -6, lineEth: 0.0000188 };
const TP = { avgCostEth: 0.00002, linePct: 4, lineEth: 0.0000208 };

describe("card_eval sentences for cost cards", () => {
  it("card_eval with cost: trigger, no trigger and latched sentences", () => {
    expect(describeText(costEval(1, "trigger", { ...SL, priceEth: 0.0000185, latched: false, pass: true }), ctx)).toBe(
      "ACME: sale 0.0000185 ETH vs. line 0.0000188 ETH (−6%) · trigger",
    );
    expect(describeText(costEval(2, "no_trigger", { ...TP, priceEth: 0.00002, latched: false, pass: false }, "tp"), ctx)).toBe(
      "ACME: sale 0.00002 ETH vs. line 0.0000208 ETH (+4%) · no trigger",
    );
    expect(describeText(costEval(3, "latched", { ...TP, priceEth: 0.000021, latched: true, pass: false }, "tp"), ctx)).toBe(
      "ACME: sale 0.000021 ETH vs. line 0.0000208 ETH (+4%) · already sold at this line",
    );
    expect(describeText(costEval(4, "no_trigger", { ...SL, priceEth: null, latched: false, pass: false }), ctx)).toBe(
      "ACME: no sale price vs. line 0.0000188 ETH (−6%) · no trigger",
    );
  });

  it("stop_loss_hold shows the note, first letter upper-cased", () => {
    const e = ev(5, "card_eval", { tokenId: ACME, outcome: "stop_loss_hold", note: "your stop loss on ACME sold; buying is held until the price is back above your stop line" } as never, {
      cardId: "dip",
      status: "skip",
    });
    expect(describeText(e, ctx)).toBe("Your stop loss on ACME sold; buying is held until the price is back above your stop line");
  });

  it("new outcomes have labels", () => {
    const labels = OUTCOME_LABEL as Record<string, string>;
    expect(labels.latched).toBe("Sold at line");
    expect(labels.stop_loss_hold).toBe("Buys held");
    expect(labels.holding_mismatch).toBe("Holding mismatch");
    expect(labels.cost_unknown).toBe("Cost unknown");
    expect(labels.exit_paused).toBe("Paused itself");
    expect(labels.cost_pending).toBe("Reading withdrawals");
  });
});

describe("price panel lines for cost cards", () => {
  const m = model as unknown as {
    costLines(events: unknown[], tokenId: string): { cardId: string; lineEth: number; linePct: number }[];
    costLineLabel(line: { lineEth: number; linePct: number }): string;
  };

  it("costLines: newest per card, stop loss first, none without cost", () => {
    const events = [
      costEval(1, "no_trigger", { ...SL, priceEth: 0.00002, latched: false, pass: false }, "sl"),
      costEval(2, "no_trigger", { ...TP, priceEth: 0.00002, latched: false, pass: false }, "tp"),
      // A newer stop-loss eval after an own re-buy moved the line.
      costEval(3, "no_trigger", { ...SL, lineEth: 0.000019, priceEth: 0.00002, latched: false, pass: false }, "sl"),
      // A window card and another token are left out.
      ev(4, "card_eval", { tokenId: ACME, outcome: "no_trigger", trigger: { changePct: 0.1, thresholdPct: -0.5, windowMin: 3, pass: false } }, { cardId: "dip", status: "skip" }),
      costEval(5, "no_trigger", { ...SL, priceEth: 0.00002, latched: false, pass: false }, "other", OTHER),
    ];
    expect(m.costLines(events, ACME)).toEqual([
      { cardId: "sl", lineEth: 0.000019, linePct: -6 },
      { cardId: "tp", lineEth: 0.0000208, linePct: 4 },
    ]);
    expect(m.costLines(events.slice(3, 4), ACME)).toEqual([]);
  });

  it("costLineLabel text", () => {
    expect(m.costLineLabel({ lineEth: 0.0000188, linePct: -6 })).toBe("Sells at 0.0000188 ETH (−6% vs. what you paid)");
    expect(m.costLineLabel({ lineEth: 0.0000208, linePct: 4 })).toBe("Sells at 0.0000208 ETH (+4% vs. what you paid)");
  });
});
