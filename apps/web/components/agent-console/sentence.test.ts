import { AGENT_EVENT_KINDS, type AgentEvent } from "@alter/core";
import { describe as group, expect, it } from "vitest";
import { ev, SAUCE } from "./fixtures";
import { describe, describeText, type SentenceContext } from "./sentence";

const ctx: SentenceContext = { symbolOf: (id) => (id === SAUCE ? "SAUCE" : undefined), perTradeLimitHbar: 0.5, dailyCapHbar: 5, topicId: "0.0.7002000" };
const TX = "0.0.7001234@1733412345.000000001";
const g = { scope: "global" as const, vault: null };

/** At least one case per kind, every status that reads differently. */
const cases: [string, AgentEvent, string][] = [
  ["tick_start", ev(1, "tick_start", {}, g), "Tick started"],
  ["tick_end ok", ev(2, "tick_end", { vaultsRead: 1, cardsEvaluated: 2, triggers: 1, decisions: 1, durationMs: 412, error: null }, g), "Read 1 vault, checked 2 cards · 1 trigger · 1 decision"],
  ["tick_end skip", ev(3, "tick_end", { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 3, error: null }, { ...g, status: "skip" }), "Another worker held the lock, so this tick did nothing"],
  ["tick_end fail", ev(4, "tick_end", { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 900, error: "mirror" }, { ...g, status: "fail" }), "The tick failed (mirror node) after 900 ms"],
  ["lock", ev(5, "lock", { acquired: true }, g), "Took the worker lock"],
  ["lock skip", ev(6, "lock", { acquired: false }, { ...g, status: "skip" }), "Another worker holds the lock"],
  ["price_read", ev(7, "price_read", { tokenId: SAUCE, symbol: "SAUCE", priceHbar: 0.42131234, pool: "0.0.1465865" }, g), "SAUCE is 0.421312 HBAR on pool 0.0.1465865"],
  ["price_read fail", ev(8, "price_read", { tokenId: SAUCE, category: "mirror" }, { ...g, status: "fail" }), "Could not read the SAUCE price (mirror node)"],
  [
    "vault_read",
    ev(9, "vault_read", { vault: "0.0.7001000", balanceHbar: 12.4, spentTodayHbar: 1, dailyCapHbar: 5, perTradeLimitHbar: 0.5, paused: false, agentSet: true }),
    "Your vault holds 12.4 HBAR · spent 1 of 5 HBAR today",
  ],
  ["vault_read paused", ev(10, "vault_read", { vault: "0.0.7001000", balanceHbar: 3, paused: true, agentSet: false }), "Your vault holds 3 HBAR · paused · agent key revoked"],
  ["vault_read fail", ev(11, "vault_read", { vault: "0.0.7001000", error: "HTTP 502", category: "mirror" }, { status: "fail" }), "Could not read your vault (mirror node)"],
  [
    "card_eval trigger",
    ev(12, "card_eval", {
      tokenId: SAUCE,
      outcome: "trigger",
      trigger: { changePct: -0.52, thresholdPct: -0.5, windowMin: 3, pass: true },
      cooldown: { pass: true, minutesSince: 9, waitMin: 2 },
      exposure: { pct: 10, maxPct: 50, pass: true },
    }),
    "SAUCE −0.52% in 3 min · threshold 0.5% · trigger",
  ],
  [
    "card_eval no trigger",
    ev(13, "card_eval", { tokenId: SAUCE, outcome: "no_trigger", trigger: { changePct: 0.1, thresholdPct: -0.5, windowMin: 3, pass: false } }, { status: "skip" }),
    "SAUCE +0.1% in 3 min · threshold 0.5% · no trigger",
  ],
  [
    "card_eval cooldown",
    ev(
      14,
      "card_eval",
      { tokenId: SAUCE, outcome: "no_trigger", trigger: { changePct: -0.8, thresholdPct: -0.5, windowMin: 3, pass: true }, cooldown: { pass: false, minutesSince: 1.2, waitMin: 2 } },
      { status: "skip" },
    ),
    "SAUCE −0.8% in 3 min · threshold 0.5% · waiting out the 2 min cooldown (1.2 min so far)",
  ],
  [
    "card_eval exposure",
    ev(
      15,
      "card_eval",
      {
        tokenId: SAUCE,
        outcome: "no_trigger",
        trigger: { changePct: -0.8, thresholdPct: -0.5, windowMin: 1440, pass: true },
        cooldown: { pass: true, minutesSince: null, waitMin: 2 },
        exposure: { pct: 62, maxPct: 50, pass: false },
      },
      { status: "skip" },
    ),
    "SAUCE −0.8% in 1 day · threshold 0.5% · SAUCE is already 62% of your vault, over 50%",
  ],
  ["card_eval no prices", ev(16, "card_eval", { tokenId: SAUCE, outcome: "no_trigger", trigger: { changePct: null, thresholdPct: -0.5, windowMin: 3, pass: false } }, { status: "skip" }), "SAUCE: not enough prices in the last 3 min · no trigger"],
  ["card_eval waiting", ev(17, "card_eval", { tokenId: SAUCE, outcome: "waiting_approval" }, { status: "skip" }), "SAUCE card waits for your answer on an earlier ask"],
  ["card_eval gas", ev(18, "card_eval", { tokenId: "0.0.99", outcome: "gas_capped" }, { status: "skip" }), "Over today's fee allowance, so this card stays quiet"],
  ["charter_check", ev(19, "charter_check", { name: "per_trade_limit", pass: false, detail: "This trade is 1 HBAR; the Charter's per-trade limit is 0.5 HBAR." }, { status: "fail" }), "Per-trade limit: This trade is 1 HBAR; the Charter's per-trade limit is 0.5 HBAR"],
  ["decision allow", ev(20, "decision", { verdict: "allow", rule: null, intentId: "i1", tokenId: SAUCE, amountHbar: 0.5 }), "Allowed: buy SAUCE with 0.5 HBAR"],
  ["decision ask", ev(21, "decision", { verdict: "ask", rule: "per_trade_limit", intentId: "i2", tokenId: SAUCE, amountHbar: 1 }), "Over your 0.5 HBAR per-trade limit → ask"],
  ["decision refuse", ev(22, "decision", { verdict: "refuse", rule: "daily_cap", intentId: "i3", tokenId: SAUCE, amountHbar: 1 }), "Over your 5 HBAR daily cap → refuse"],
  ["decision odd rule", ev(23, "decision", { verdict: "refuse", rule: "onchain_rejected", intentId: "i4", tokenId: SAUCE, amountHbar: 1 }), "Onchain rejected → refuse"],
  ["swap ok", ev(24, "swap_sent", { intentId: "i1", txId: TX, txStatus: "SUCCESS", amountHbar: 0.5 }), "Swap sent 0.0.7001234@1733… SUCCESS"],
  ["swap unknown", ev(25, "swap_sent", { intentId: "i1", txId: TX, txStatus: "UNKNOWN", amountHbar: 0.5 }, { status: "skip" }), "Swap sent 0.0.7001234@1733… UNKNOWN · checking again later"],
  ["swap fail", ev(26, "swap_sent", { intentId: "i1", txId: null, txStatus: null, amountHbar: 0.5, error: "CONTRACT_REVERT_EXECUTED", category: "swap" }, { status: "fail" }), "Swap failed: CONTRACT_REVERT_EXECUTED"],
  ["schedule_created", ev(27, "schedule_created", { intentId: "i2", scheduleId: "0.0.7440001" }), "Asked for your signature: schedule 0.0.7440001"],
  ["schedule_created fail", ev(28, "schedule_created", { intentId: "i2", scheduleId: null, category: "other" }, { status: "fail" }), "Could not create the ask for your signature (other)"],
  ["schedule_deleted", ev(29, "schedule_deleted", { scheduleId: "0.0.7440001" }), "Removed schedule 0.0.7440001"],
  ["hcs_write", ev(30, "hcs_write", { type: "decision", sequence: 41 }), "Wrote the decision to HCS · message #41"],
  ["hcs_write fail", ev(31, "hcs_write", { type: "charter", sequence: null, category: "hcs" }, { status: "fail" }), "Could not write the charter to HCS (HCS) · it will retry"],
  ["reconcile", ev(32, "reconcile", { what: "trade_settled", txId: TX, txStatus: "SUCCESS" }), "A trade with an unknown result settled 0.0.7001234@1733… SUCCESS"],
  ["reconcile schedule", ev(33, "reconcile", { what: "schedule_closed", scheduleId: "0.0.7440001" }), "The schedule closed · schedule 0.0.7440001"],
  ["hcs_retry", ev(34, "hcs_retry", { decisionId: 7, sequence: 42 }), "Retried an HCS write · message #42"],
  ["hcs_retry fail", ev(35, "hcs_retry", { decisionId: 7, sequence: null }, { status: "fail" }), "Retried an HCS write; it failed again"],
  ["error", ev(36, "error", { category: "mirror", where: "price_read", message: "HTTP 502" }), "Mirror node error in price read: HTTP 502"],
  ["error global", ev(37, "error", { category: "other", where: "tick" }, g), "Other error in tick"],
];

group("describe", () => {
  it.each(cases)("%s", (_, e, text) => {
    expect(describeText(e, ctx)).toBe(text);
  });

  it("covers every kind", () => {
    const covered = new Set(cases.map(([, e]) => e.kind));
    expect(AGENT_EVENT_KINDS.filter((k) => !covered.has(k))).toEqual([]);
  });

  it("links tx IDs, schedules and HCS messages to HashScan testnet", () => {
    const swap = describe(cases.find(([n]) => n === "swap ok")![1], ctx);
    expect(swap[1]).toMatchObject({ id: TX, href: "https://hashscan.io/testnet/transaction/0.0.7001234-1733412345-000000001" });
    const hcs = describe(cases.find(([n]) => n === "hcs_write")![1], ctx);
    expect(hcs[1]).toMatchObject({ href: "https://hashscan.io/testnet/topic/0.0.7002000/message/41" });
    const sched = describe(cases.find(([n]) => n === "schedule_created")![1], ctx);
    expect(sched[1]).toMatchObject({ href: "https://hashscan.io/testnet/schedule/0.0.7440001" });
  });

  it("skips the HCS link without a topic, and names a token by ID without a symbol", () => {
    const hcs = describe(cases.find(([n]) => n === "hcs_write")![1], {});
    expect(hcs[1]).toMatchObject({ label: "#41", href: undefined });
    expect(describeText(cases.find(([n]) => n === "decision ask")![1], {})).toBe("Over your per-trade limit → ask");
    expect(describeText(ev(1, "card_eval", { tokenId: "0.0.42", outcome: "no_price" }, { status: "skip" }))).toBe("No 0.0.42 price this tick, so the card was skipped");
  });
});
