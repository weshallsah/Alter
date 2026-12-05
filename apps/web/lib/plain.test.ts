import { describe, expect, it } from "vitest";
import { agentStatus, approvalExpiry, approvalSentence, decisionSentence, firstRunSteps, priceMove, withNextStep } from "./plain";
import type { ApprovalRow, DecisionRow, Status } from "./types";

const REASON = "Card matched. Price moved -0.65% in the last 1 min; the card wants a drop of 0.5% within 1 min.";
const decision = (over: Partial<DecisionRow>): DecisionRow => ({
  id: 40,
  event: "evaluated",
  verdict: "allow",
  checks: [],
  failedCheck: null,
  explanation: "Allowed.",
  txId: "0.0.1@1.2",
  txStatus: "SUCCESS",
  hcsSequence: 1,
  createdAt: "2026-12-05T11:54:27Z",
  txUrl: null,
  hcsUrl: null,
  hcsMessageUrl: null,
  intent: { amountIn: 0.5, tokenOut: "0.0.1183558", tokenOutSymbol: "SAUCE", reason: REASON },
  card: { id: "c", sentence: "s" },
  ...over,
});

describe("timeline sentences", () => {
  it("reads the price move from the agent's reason", () => {
    expect(priceMove(REASON)).toBe("the price fell 0.65% in a minute");
    expect(priceMove("Price moved 1.2% in the last 5 min")).toBe("the price rose 1.2% in 5 minutes");
    expect(priceMove("no move here")).toBeNull();
  });

  it("a trade that went through", () => {
    expect(decisionSentence(decision({}))).toEqual({ text: "Bought 0.5 HBAR of SAUCE because the price fell 0.65% in a minute.", tone: "ok" });
  });

  it("a trade the contract refused says why in plain words", () => {
    const d = decisionSentence(decision({ txStatus: "CONTRACT_REVERT_EXECUTED", explanation: "Allowed. The wallet contract rejected the trade on-chain: NotAgent()." }));
    expect(d.text).toBe("Tried to buy 0.5 HBAR of SAUCE because the price fell 0.65% in a minute, but the agent did not have access to the wallet at that moment. Nothing was bought.");
    expect(d.tone).toBe("bad");
  });

  it("an ask, an approval, a rejection and a refusal", () => {
    expect(decisionSentence(decision({ verdict: "ask", failedCheck: "per_trade_limit", amountIn: 3, txStatus: null } as Partial<DecisionRow>)).text).toMatch(/^Asked you before buying 0.5 HBAR of SAUCE because .*: it is more than your per-trade limit\.$/);
    expect(decisionSentence(decision({ event: "approved", verdict: "ask" })).text).toBe("You approved it: bought 0.5 HBAR of SAUCE because the price fell 0.65% in a minute.");
    expect(decisionSentence(decision({ event: "rejected", verdict: "ask", txStatus: null })).text).toBe("You rejected buying 0.5 HBAR of SAUCE. Nothing was bought.");
    expect(decisionSentence(decision({ verdict: "refuse", failedCheck: "daily_cap", txStatus: null })).text).toBe("Did not buy 0.5 HBAR of SAUCE: it would go over your daily spending limit. Nothing was sent.");
  });

  it("an unknown check still reads as a sentence", () => {
    expect(decisionSentence(decision({ verdict: "refuse", failedCheck: "new_check", txStatus: null })).text).toBe("Did not buy 0.5 HBAR of SAUCE: no reason was recorded. Nothing was sent.");
  });
});

const approval: ApprovalRow = {
  id: "a",
  status: "pending",
  scheduleId: "0.0.99",
  scheduleUrl: null,
  createdAt: "2026-12-05T12:00:00Z",
  intent: { amountIn: 3, tokenOut: "0.0.1183558", tokenOutSymbol: "SAUCE", reason: "Price moved -0.8% in the last 1 min" },
  card: { id: "c", sentence: "s" },
};

describe("a pending approval as a sentence", () => {
  const now = Date.parse("2026-12-05T12:06:30Z");

  it("expires 30 minutes after it was made, when it is a scheduled transaction", () => {
    expect(approvalExpiry(approval, now)).toEqual({ at: new Date("2026-12-05T12:30:00Z"), minutesLeft: 24 });
    expect(approvalExpiry({ ...approval, scheduleId: null }, now)).toBeNull();
  });

  it("says what, how much, why and until when", () => {
    const s = approvalSentence(approval, 2, now);
    expect(s.what).toBe("Your agent wants to buy SAUCE with 3 HBAR.");
    expect(s.why).toBe("It's following your habit: the price fell 0.8% in a minute. It needs your OK because 3 HBAR is more than your 2 HBAR per-trade limit.");
    expect(s.expires).toMatch(/^If you don't answer, it expires in 24 minutes \(at .+\)\.$/);
  });

  it("an expired request says so", () => {
    expect(approvalSentence(approval, 2, Date.parse("2026-12-05T12:31:00Z")).expires).toMatch(/has expired/);
  });

  it("a request with no schedule waits", () => {
    expect(approvalSentence({ ...approval, scheduleId: null }, null, now).expires).toBe("This request waits until you answer.");
  });
});

const status = (over: Partial<Status> & { armed?: number; balance?: number; paused?: boolean; key?: "ours" | "revoked" | "other"; ago?: number }): Status =>
  ({
    network: "testnet",
    demo: false,
    enforcement: "on-chain",
    approvalPath: "scheduled-transaction",
    ownerKeyInBackend: true,
    llmConfigured: true,
    chainError: null,
    wallet: { address: "0x", contractId: "0.0.1", url: "", balanceHbar: over.balance ?? 6, paused: over.paused ?? false, perTradeLimit: 2, dailyCap: 10, spentToday: 3, tokens: [] },
    agent: null,
    owner: null,
    topic: null,
    worker: { lastTickAt: "", secondsAgo: over.ago ?? 2, armedCards: over.armed ?? 0, agentKey: { state: over.key ?? "ours" } },
    charter: null,
    ...over,
  }) as Status;

describe("agent status in words", () => {
  it("Active, Paused or Stopped", () => {
    expect(agentStatus(status({ armed: 1 })).word).toBe("Active");
    expect(agentStatus(status({ armed: 1 })).detail).toBe("Following 1 habit.");
    expect(agentStatus(status({ paused: true })).word).toBe("Paused");
    expect(agentStatus(status({ key: "revoked" }))).toMatchObject({ word: "Stopped", detail: "You removed the agent's access." });
    expect(agentStatus(status({ ago: 90 })).word).toBe("Stopped");
    expect(agentStatus(status({ worker: null })).word).toBe("Stopped");
    expect(agentStatus(null).word).toBe("Connecting");
  });

  it("a revoked agent is Stopped even while paused", () => {
    expect(agentStatus(status({ key: "revoked", paused: true })).word).toBe("Stopped");
  });
});

describe("first-run checklist", () => {
  it("three steps, each done from the live state", () => {
    const steps = firstRunSteps(status({ balance: 0 }))!;
    expect(steps.map((s) => [s.key, s.done])).toEqual([
      ["fund", false],
      ["limits", false],
      ["habit", false],
    ]);
    const done = firstRunSteps(status({ balance: 6, armed: 1, charter: { version: 1 } as Status["charter"] }))!;
    expect(done.every((s) => s.done)).toBe(true);
  });

  it("each step links to the right place", () => {
    expect(firstRunSteps(status({}))!.map((s) => s.href)).toEqual(["#move-funds", "#edit-rules", "#habits"]);
  });

  it("hidden until the status is known", () => {
    expect(firstRunSteps(null)).toBeNull();
    expect(firstRunSteps(status({ wallet: null }))).toBeNull();
  });
});

describe("errors say what to do next", () => {
  it("adds a next step", () => {
    expect(withNextStep("The dashboard server is not reachable.")).toMatch(/reload the page\.$/);
    expect(withNextStep("Could not read Hedera testnet (mirror node) just now.")).toMatch(/tries again by itself/);
    expect(withNextStep("The request failed (HTTP 502).")).toMatch(/try again/);
    expect(withNextStep("Something odd")).toBe("Something odd. Try again in a moment; if it keeps happening, reload the page.");
  });

  it("leaves a message that already says what to do", () => {
    expect(withNextStep("The assistant could not answer just now. Try again in a moment.")).toBe("The assistant could not answer just now. Try again in a moment.");
  });
});
