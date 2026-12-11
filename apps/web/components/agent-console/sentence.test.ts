import { AGENT_EVENT_KINDS, type AgentEvent } from "@alter/core";
import { describe as group, expect, it } from "vitest";
import { ev, SAUCE } from "./fixtures";
import { describe, describeText, type SentenceContext } from "./sentence";

const ctx: SentenceContext = { symbolOf: (id) => (id === SAUCE ? "SAUCE" : undefined), perTradeLimitEth: 0.5, dailyCapEth: 5 };
const TX = "0x" + "6a".repeat(32);
const SHORT = "0x6a6a6a6a…6a6a";
const g = { scope: "global" as const, vault: null };

/** At least one case per kind, every status that reads differently. */
const cases: [string, AgentEvent, string][] = [
  ["tick_start", ev(1, "tick_start", {}, g), "Tick started"],
  ["tick_end ok", ev(2, "tick_end", { vaultsRead: 1, cardsEvaluated: 2, triggers: 1, decisions: 1, durationMs: 412, error: null }, g), "Read 1 vault, checked 2 cards · 1 trigger · 1 decision"],
  ["tick_end skip", ev(3, "tick_end", { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 3, error: null }, { ...g, status: "skip" }), "Another worker held the lock, so this tick did nothing"],
  ["tick_end fail", ev(4, "tick_end", { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 900, error: "rpc" }, { ...g, status: "fail" }), "The tick failed (RPC) after 900 ms"],
  ["lock", ev(5, "lock", { acquired: true }, g), "Took the worker lock"],
  ["lock skip", ev(6, "lock", { acquired: false }, { ...g, status: "skip" }), "Another worker holds the lock"],
  ["price_read", ev(7, "price_read", { tokenId: SAUCE, symbol: "SAUCE", priceEth: 0.42131234, pool: "0x0000000000000000000000000000000000165e09" }, g), "SAUCE is 0.421312 ETH on pool 0x0000000000000000000000000000000000165e09"],
  ["price_read fail", ev(8, "price_read", { tokenId: SAUCE, category: "rpc" }, { ...g, status: "fail" }), "Could not read the SAUCE price (RPC)"],
  [
    "vault_read",
    ev(9, "vault_read", { vault: "0x00000000000000000000000000000000006ad3a8", balanceEth: 12.4, spentTodayEth: 1, dailyCapEth: 5, perTradeLimitEth: 0.5, paused: false, agentSet: true }),
    "Your vault holds 12.4 ETH · spent 1 of 5 ETH today",
  ],
  ["vault_read paused", ev(10, "vault_read", { vault: "0x00000000000000000000000000000000006ad3a8", balanceEth: 3, paused: true, agentSet: false }), "Your vault holds 3 ETH · paused · agent key revoked"],
  ["vault_read fail", ev(11, "vault_read", { vault: "0x00000000000000000000000000000000006ad3a8", error: "HTTP 502", category: "rpc" }, { status: "fail" }), "Could not read your vault (RPC)"],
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
  ["card_eval gas", ev(18, "card_eval", { tokenId: "0x0000000000000000000000000000000000000063", outcome: "gas_capped" }, { status: "skip" }), "Over today's fee allowance, so this card stays quiet"],
  ["charter_check", ev(19, "charter_check", { name: "per_trade_limit", pass: false, detail: "This trade is 1 ETH; the Charter's per-trade limit is 0.5 ETH." }, { status: "fail" }), "Per-trade limit: This trade is 1 ETH; the Charter's per-trade limit is 0.5 ETH"],
  ["decision allow", ev(20, "decision", { verdict: "allow", rule: null, intentId: "i1", tokenId: SAUCE, amountEth: 0.5 }), "Allowed: buy SAUCE with 0.5 ETH"],
  ["decision ask", ev(21, "decision", { verdict: "ask", rule: "per_trade_limit", intentId: "i2", tokenId: SAUCE, amountEth: 1 }), "Over your 0.5 ETH per-trade limit → ask"],
  ["decision refuse", ev(22, "decision", { verdict: "refuse", rule: "daily_cap", intentId: "i3", tokenId: SAUCE, amountEth: 1 }), "Over your 5 ETH daily cap → refuse"],
  ["decision odd rule", ev(23, "decision", { verdict: "refuse", rule: "onchain_rejected", intentId: "i4", tokenId: SAUCE, amountEth: 1 }), "Onchain rejected → refuse"],
  ["swap ok", ev(24, "swap_sent", { intentId: "i1", txId: TX, txStatus: "success", amountEth: 0.5 }), `Swap sent ${SHORT} success`],
  ["swap unknown", ev(25, "swap_sent", { intentId: "i1", txId: TX, txStatus: "unknown", amountEth: 0.5 }, { status: "skip" }), `Swap sent ${SHORT} unknown · checking again later`],
  ["swap fail", ev(26, "swap_sent", { intentId: "i1", txId: null, txStatus: null, amountEth: 0.5, error: "execution reverted", category: "swap" }, { status: "fail" }), "Swap failed: execution reverted"],
  ["reconcile", ev(32, "reconcile", { what: "trade_settled", txId: TX, txStatus: "success" }), `A trade with an unknown result settled ${SHORT} success`],
  ["reconcile executed", ev(33, "reconcile", { what: "ask_executed", txId: TX }), `You approved the ask; the trade went through ${SHORT}`],
  ["reconcile expired", ev(34, "reconcile", { what: "ask_expired" }), "The ask expired before you answered"],
  ["error", ev(36, "error", { category: "rpc", where: "price_read", message: "HTTP 502" }), "RPC error in price read: HTTP 502"],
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

  it("links tx hashes to Basescan", () => {
    const swap = describe(cases.find(([n]) => n === "swap ok")![1], ctx);
    expect(swap[1]).toMatchObject({ id: TX, href: `https://sepolia.basescan.org/tx/${TX}` });
  });

  it("names a token by address without a symbol", () => {
    expect(describeText(cases.find(([n]) => n === "decision ask")![1], {})).toBe("Over your per-trade limit → ask");
    expect(describeText(ev(1, "card_eval", { tokenId: "0x000000000000000000000000000000000000002a", outcome: "no_price" }, { status: "skip" }))).toBe("No 0x000000000000000000000000000000000000002a price this tick, so the card was skipped");
  });
});
