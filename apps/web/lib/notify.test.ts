import { describe, expect, it } from "vitest";
import { arrived, noticesFrom, unseen } from "./notify";
import type { ApprovalRow, DecisionRow, Proposal } from "./types";

const intent = { amountIn: 5, tokenOut: "0.0.1183558", tokenOutSymbol: "SAUCE", reason: "r" };
const card = { id: "c1", sentence: "s" };
const approval = (id: string, status: ApprovalRow["status"], createdAt: string): ApprovalRow => ({ id, status, scheduleId: null, scheduleUrl: null, createdAt, intent, card });
const decision = (id: number, verdict: DecisionRow["verdict"], event: DecisionRow["event"], createdAt: string): DecisionRow =>
  ({ id, event, verdict, checks: [], failedCheck: verdict === "refuse" ? "token_banned" : null, explanation: "", txId: null, txStatus: null, hcsSequence: null, createdAt, txUrl: null, hcsUrl: null, hcsMessageUrl: null, intent, card }) as DecisionRow;
const proposal = (id: string, createdAt: string): Proposal => ({
  id,
  cardId: "c1",
  cardStatus: "armed",
  change: { field: "action.sizeAmount", from: 5, to: 2 },
  reason: "r",
  currentSentence: "a",
  proposedSentence: "b",
  createdAt,
});

describe("notices", () => {
  const sources = {
    approvals: [approval("a1", "pending", "2026-12-05T10:00:00Z"), approval("a2", "approved", "2026-12-05T10:01:00Z")],
    proposals: [proposal("p1", "2026-12-05T10:02:00Z")],
    decisions: [
      decision(1, "refuse", "evaluated", "2026-12-05T10:03:00Z"),
      decision(2, "allow", "evaluated", "2026-12-05T10:04:00Z"),
      decision(3, "ask", "rejected", "2026-12-05T10:05:00Z"),
    ],
  };

  it("come from pending approvals, suggestions and refusals only, newest first", () => {
    const list = noticesFrom(sources);
    expect(list.map((n) => n.key)).toEqual(["refusal:1", "suggestion:p1", "approval:a1"]);
    expect(list[0]!.body).toBe("5 HBAR of SAUCE: you banned this token in your rules. Nothing was sent.");
  });

  it("sources not loaded yet give nothing", () => {
    expect(noticesFrom({ approvals: null, proposals: null, decisions: null })).toEqual([]);
  });

  it("nothing is new on the first poll; later, only keys not seen before", () => {
    const list = noticesFrom(sources);
    expect(arrived(null, list)).toEqual([]);
    const before = new Set(["refusal:1", "approval:a1"]);
    expect(arrived(before, list).map((n) => n.key)).toEqual(["suggestion:p1"]);
  });

  it("unseen means newer than when the owner last opened the list", () => {
    const list = noticesFrom(sources);
    expect(unseen(list, Date.parse("2026-12-05T10:01:30Z")).map((n) => n.key)).toEqual(["refusal:1", "suggestion:p1"]);
    expect(unseen(list, Date.parse("2026-12-05T11:00:00Z"))).toEqual([]);
  });
});
