import { describe, expect, it } from "vitest";
import { CHECK_NAMES, evaluate, type AgentState, type Charter, type CheckName, type Intent, type Verdict } from "./index.js";

const SAUCE = "0x0000000000000000000000000000000000120f46";
const BANNED = "0x00000000000000000000000000000000000003e7";
const UNKNOWN = "0x000000000000000000000000000000000000022b";

const charter: Charter = {
  allowedTokens: [SAUCE],
  bannedTokens: [BANNED],
  maxTradeAmount: 2,
  dailyCapAmount: 10,
  maxSlippageBps: 100,
  statement: "Small SAUCE buys only.",
  hash: "charter-hash",
  version: 1,
};

const baseIntent: Intent = {
  id: "11111111-1111-4111-8111-111111111111",
  cardId: "22222222-2222-4222-8222-222222222222",
  tokenIn: "ETH",
  tokenOut: SAUCE,
  tokenOutSymbol: "SAUCE",
  amountIn: 1,
  expectedSlippageBps: 40,
  reason: "card matched",
  createdAt: "2026-12-05T10:00:00.000Z",
};

const baseState: AgentState = { paused: false, spentTodayAmount: 0 };

interface Row {
  name: string;
  intent?: Partial<Intent>;
  charter?: Partial<Charter>;
  state?: Partial<AgentState>;
  verdict: Verdict;
  failedCheck?: CheckName;
  /** The explanation must name the Charter rule in plain language. */
  explains: RegExp;
}

const table: Row[] = [
  // allow
  { name: "inside every limit", verdict: "allow", explains: /Allowed\. SAUCE is on the allowed list/ },
  { name: "exactly at the per-trade limit", intent: { amountIn: 2 }, verdict: "allow", explains: /per-trade limit \(2 ETH\)/ },
  { name: "exactly fills the daily cap", state: { spentTodayAmount: 9 }, verdict: "allow", explains: /daily cap \(10 ETH\)/ },
  { name: "slippage exactly at the maximum", intent: { expectedSlippageBps: 100 }, verdict: "allow", explains: /Allowed/ },

  // ask: only the per-trade limit fails
  {
    name: "above the per-trade limit, otherwise valid",
    intent: { amountIn: 5 },
    verdict: "ask",
    failedCheck: "per_trade_limit",
    explains: /your signature.*5 ETH.*per-trade limit is 2 ETH/,
  },
  {
    name: "just above the per-trade limit",
    intent: { amountIn: 2.00000001 },
    verdict: "ask",
    failedCheck: "per_trade_limit",
    explains: /per-trade limit is 2 ETH/,
  },

  // refuse: one row per check
  { name: "paused", state: { paused: true }, verdict: "refuse", failedCheck: "paused", explains: /You paused the agent/ },
  {
    name: "banned token",
    intent: { tokenOut: BANNED, tokenOutSymbol: "RUG" },
    verdict: "refuse",
    failedCheck: "token_banned",
    explains: /RUG is on the Charter's banned list/,
  },
  {
    name: "token not on the allowed list",
    intent: { tokenOut: UNKNOWN, tokenOutSymbol: undefined },
    verdict: "refuse",
    failedCheck: "token_allowlisted",
    explains: /0x0{37}22b is not on the Charter's allowed list/,
  },
  {
    name: "slippage too high",
    intent: { expectedSlippageBps: 250 },
    verdict: "refuse",
    failedCheck: "slippage",
    explains: /Expected slippage is 2\.5%; the Charter allows at most 1%/,
  },
  {
    name: "daily cap exhausted",
    state: { spentTodayAmount: 9.5 },
    verdict: "refuse",
    failedCheck: "daily_cap",
    explains: /9\.5 ETH spent today plus this 1 ETH would exceed the Charter's daily cap of 10 ETH/,
  },

  // order: the earliest failing check wins
  {
    name: "paused wins over everything else",
    intent: { tokenOut: BANNED, amountIn: 50, expectedSlippageBps: 900 },
    state: { paused: true, spentTodayAmount: 10 },
    verdict: "refuse",
    failedCheck: "paused",
    explains: /paused/,
  },
  {
    name: "a token both banned and allowed is banned",
    charter: { allowedTokens: [SAUCE, BANNED] },
    intent: { tokenOut: BANNED },
    verdict: "refuse",
    failedCheck: "token_banned",
    explains: /banned list/,
  },
  {
    name: "not allowlisted wins over slippage",
    intent: { tokenOut: UNKNOWN, expectedSlippageBps: 900 },
    verdict: "refuse",
    failedCheck: "token_allowlisted",
    explains: /allowed list/,
  },
  {
    name: "slippage wins over the daily cap",
    intent: { expectedSlippageBps: 900 },
    state: { spentTodayAmount: 10 },
    verdict: "refuse",
    failedCheck: "slippage",
    explains: /slippage/,
  },
  {
    name: "above the per-trade limit AND over the daily cap is a refusal, not an ask",
    intent: { amountIn: 5 },
    state: { spentTodayAmount: 8 },
    verdict: "refuse",
    failedCheck: "daily_cap",
    explains: /daily cap/,
  },
];

describe("evaluate", () => {
  it.each(table)("$name -> $verdict", (row) => {
    const intent = { ...baseIntent, ...row.intent };
    const decision = evaluate(intent, { ...charter, ...row.charter }, { ...baseState, ...row.state });

    expect(decision.verdict).toBe(row.verdict);
    expect(decision.failedCheck).toBe(row.failedCheck);
    expect(decision.explanation).toMatch(row.explains);
    expect(decision.intentId).toBe(intent.id);
    expect(decision.charterHash).toBe("charter-hash");

    // The checks ran in the documented order and stopped at the first failure.
    const names = decision.checks.map((c) => c.name);
    const stopAt = row.failedCheck ? CHECK_NAMES.indexOf(row.failedCheck) + 1 : CHECK_NAMES.length;
    expect(names).toEqual(CHECK_NAMES.slice(0, stopAt));
    expect(decision.checks.slice(0, -1).every((c) => c.pass)).toBe(true);
    expect(decision.checks.at(-1)?.pass).toBe(row.failedCheck === undefined);
    for (const check of decision.checks) expect(check.detail.length).toBeGreaterThan(0);
  });

  it("the table has a refusal for every check that can refuse, and an ask", () => {
    const refused = new Set(table.filter((r) => r.verdict === "refuse").map((r) => r.failedCheck));
    expect([...refused].sort()).toEqual(CHECK_NAMES.filter((n) => n !== "per_trade_limit").sort());
    expect(table.some((r) => r.verdict === "ask" && r.failedCheck === "per_trade_limit")).toBe(true);
    expect(table.some((r) => r.verdict === "allow")).toBe(true);
  });

  it("is pure: the same inputs give the same decision and the inputs are not changed", () => {
    const frozenCharter = Object.freeze({ ...charter, allowedTokens: Object.freeze([...charter.allowedTokens]) as string[] });
    const a = evaluate(Object.freeze({ ...baseIntent }), frozenCharter, Object.freeze({ ...baseState }));
    const b = evaluate(Object.freeze({ ...baseIntent }), frozenCharter, Object.freeze({ ...baseState }));
    expect(a).toEqual(b);
  });
});

describe("a sell intent", () => {
  it("is held to the same ETH limits, measured on what the sale brings", () => {
    const charter = { allowedTokens: ["0x0000000000000000000000000000000000120f46"], bannedTokens: [], maxTradeAmount: 2, dailyCapAmount: 10, maxSlippageBps: 100, statement: "s", hash: "h", version: 1 };
    const intent = {
      id: "00000000-0000-4000-8000-000000000009",
      cardId: "00000000-0000-4000-8000-000000000001",
      side: "sell" as const,
      tokenIn: "ETH" as const,
      tokenOut: "0x0000000000000000000000000000000000120f46",
      tokenOutSymbol: "SAUCE",
      amountIn: 3,
      tokenAmount: 150,
      expectedSlippageBps: 30,
      reason: "r",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const ask = evaluate(intent, charter, { paused: false, spentTodayAmount: 0 });
    expect(ask.verdict).toBe("ask");
    expect(ask.checks.at(-1)!.detail).toBe("This sale brings about 3 ETH; the Charter's per-trade limit is 2 ETH.");
    const ok = evaluate({ ...intent, amountIn: 1.5 }, charter, { paused: false, spentTodayAmount: 0 });
    expect(ok.explanation).toMatch(/^Allowed\. SAUCE is on the allowed list and selling for about 1.5 ETH is within/);
    expect(evaluate({ ...intent, amountIn: 1.5 }, charter, { paused: false, spentTodayAmount: 9 }).failedCheck).toBe("daily_cap");
  });
});
