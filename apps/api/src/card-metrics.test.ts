import { describe, expect, it } from "vitest";
import { cardMetrics, evidenceAtArm, evidenceFromHabit, shownVerdict, txIdTime, type DecisionEvent } from "./card-metrics.js";

const A = "card-a";
const B = "card-b";
const ev = (cardId: string, event: DecisionEvent["event"], verdict: DecisionEvent["verdict"], at: string): DecisionEvent => ({
  cardId,
  event,
  verdict,
  createdAt: at,
});

describe("cardMetrics", () => {
  it("counts fires by verdict, owner answers apart, and the last fire", () => {
    const m = cardMetrics([
      ev(A, "evaluated", "allow", "2026-12-05T10:00:00Z"),
      ev(A, "evaluated", "ask", "2026-12-05T10:05:00Z"),
      ev(A, "approved", "ask", "2026-12-05T10:06:00Z"),
      ev(A, "evaluated", "ask", "2026-12-05T10:10:00Z"),
      ev(A, "rejected", "ask", "2026-12-05T10:11:00Z"),
      ev(A, "evaluated", "refuse", "2026-12-05T09:00:00Z"),
      ev(B, "evaluated", "refuse", "2026-12-05T08:00:00Z"),
    ]);
    expect(m.get(A)).toEqual({ fires: 4, allowed: 1, asked: 2, approved: 1, rejected: 1, refused: 1, lastFiredAt: "2026-12-05T10:10:00.000Z" });
    expect(m.get(B)).toMatchObject({ fires: 1, refused: 1, lastFiredAt: "2026-12-05T08:00:00.000Z" });
  });

  it("counts an allowed trade the vault rejected as refused", () => {
    const rows: DecisionEvent[] = [
      { cardId: A, event: "evaluated", verdict: "allow", txStatus: "SUCCESS", createdAt: "2026-12-05T10:00:00Z" },
      { cardId: A, event: "evaluated", verdict: "allow", txStatus: "CONTRACT_REVERT_EXECUTED", createdAt: "2026-12-05T10:05:00Z" },
      { cardId: A, event: "evaluated", verdict: "allow", txStatus: null, createdAt: "2026-12-05T10:06:00Z" },
    ];
    const m = cardMetrics(rows).get(A)!;
    expect([m.fires, m.allowed, m.refused]).toEqual([3, 1, 2]);
    expect(shownVerdict({ event: "evaluated", verdict: "allow" })).toBe("allow");
    expect(shownVerdict({ event: "approved", verdict: "allow", txStatus: null })).toBe("allow");
  });

  it("counts an UNKNOWN trade as pending until a settled row gives its status", () => {
    const rows: DecisionEvent[] = [
      { cardId: A, intentId: "i1", event: "evaluated", verdict: "allow", txStatus: "UNKNOWN", createdAt: "2026-12-05T10:00:00Z" },
      { cardId: A, intentId: "i2", event: "evaluated", verdict: "allow", txStatus: "UNKNOWN", createdAt: "2026-12-05T10:01:00Z" },
      { cardId: A, intentId: "i2", event: "settled", verdict: "allow", txStatus: "CONTRACT_REVERT_EXECUTED", createdAt: "2026-12-05T10:09:00Z" },
    ];
    expect(shownVerdict(rows[0]!)).toBe("allow");
    expect(cardMetrics(rows).get(A)).toMatchObject({ fires: 2, allowed: 1, refused: 1, lastFiredAt: "2026-12-05T10:01:00.000Z" });
  });

  it("an owner answer is not a fire", () => {
    expect(cardMetrics([ev(A, "approved", "ask", "2026-12-05T10:06:00Z")]).get(A)).toMatchObject({ fires: 0, approved: 1, lastFiredAt: null });
  });

  it("has no metrics for a card that never fired", () => {
    expect(cardMetrics([]).get(A)).toBeUndefined();
  });

  it("has no field that reads as profit", () => {
    const keys = Object.keys(cardMetrics([ev(A, "evaluated", "allow", "2026-12-05T10:00:00Z")]).get(A)!);
    expect(keys.join(" ")).not.toMatch(/profit|pnl|gain|loss|return|value/i);
  });
});

describe("evidence", () => {
  it("records count, window, last observed and the backtest counts", () => {
    const e = evidenceAtArm([{ ts: "2026-12-04T10:30:00Z" }, { ts: "2026-12-04T10:00:00Z" }], {
      fired: 18,
      coincided: 16,
      extra: 2,
      missed: 4,
      realTrades: 20,
      toleranceMin: 1,
      fires: [],
    });
    expect(e).toEqual({
      supportingTrades: 2,
      from: "2026-12-04T10:00:00.000Z",
      to: "2026-12-04T10:30:00.000Z",
      lastObserved: "2026-12-04T10:30:00.000Z",
      backtest: { fired: 18, matched: 16, extra: 2, missed: 4, realTrades: 20 },
    });
  });

  it("reads a transaction's time from both ID formats", () => {
    expect(txIdTime("0.0.11722872@1796421973.074391137")).toBe(new Date(1796421973074).toISOString());
    expect(txIdTime("0.0.11722872-1796421973-074391137")).toBe(new Date(1796421973074).toISOString());
    expect(txIdTime("nonsense")).toBeNull();
  });

  it("falls back to the stored habit, with no backtest", () => {
    const e = evidenceFromHabit({ evidenceTxIds: ["0.0.1@1796421973.0", "0.0.1@1796420000.0"] } as never);
    expect(e?.supportingTrades).toBe(2);
    expect(e?.backtest).toBeNull();
  });
});
