import type { AgentState, Charter, Check, CheckName, Decision, Intent, Verdict } from "./schemas.js";

/** Trim float noise: 2.0000000001 prints as 2. */
export function formatAmount(n: number): string {
  return String(Number(n.toFixed(8)));
}

const pct = (bps: number) => `${formatAmount(bps / 100)}%`;

type Step = (intent: Intent, charter: Charter, state: AgentState, token: string) => Check;

// The order is part of the contract with the owner: see the brief and the tests.
const STEPS: Step[] = [
  (_i, _c, state) => ({
    name: "paused",
    pass: !state.paused,
    detail: state.paused ? "You paused the agent." : "The agent is not paused.",
  }),
  (intent, charter, _s, token) => {
    const banned = charter.bannedTokens.includes(intent.tokenOut);
    return {
      name: "token_banned",
      pass: !banned,
      detail: banned ? `${token} is on the Charter's banned list.` : `${token} is not on the Charter's banned list.`,
    };
  },
  (intent, charter, _s, token) => {
    const allowed = charter.allowedTokens.includes(intent.tokenOut);
    return {
      name: "token_allowlisted",
      pass: allowed,
      detail: allowed ? `${token} is on the Charter's allowed list.` : `${token} is not on the Charter's allowed list.`,
    };
  },
  (intent, charter) => {
    const pass = intent.expectedSlippageBps <= charter.maxSlippageBps;
    return {
      name: "slippage",
      pass,
      detail: `Expected slippage is ${pct(intent.expectedSlippageBps)}; the Charter allows at most ${pct(charter.maxSlippageBps)}.`,
    };
  },
  (intent, charter, state) => {
    const pass = state.spentTodayAmount + intent.amountIn <= charter.dailyCapAmount;
    return {
      name: "daily_cap",
      pass,
      detail: `${formatAmount(state.spentTodayAmount)} HBAR spent today plus this ${formatAmount(intent.amountIn)} HBAR ${pass ? "stays within" : "would exceed"} the Charter's daily cap of ${formatAmount(charter.dailyCapAmount)} HBAR.`,
    };
  },
  (intent, charter) => {
    const pass = intent.amountIn <= charter.maxTradeAmount;
    return {
      name: "per_trade_limit",
      pass,
      detail: `This ${intent.side === "sell" ? "sale brings about" : "trade is"} ${formatAmount(intent.amountIn)} HBAR; the Charter's per-trade limit is ${formatAmount(charter.maxTradeAmount)} HBAR.`,
    };
  },
];

/** The one check whose failure means "ask the owner" instead of "refuse". */
const ASK_CHECK: CheckName = "per_trade_limit";

/**
 * Decide whether an intent may proceed under the Charter.
 * Pure: no I/O, no clock, no randomness. Same inputs, same decision.
 *
 * The checks run in a fixed order and stop at the first failure. Failing only
 * the per-trade limit gives "ask"; any earlier failure gives "refuse".
 */
export function evaluate(intent: Intent, charter: Charter, state: AgentState): Decision {
  const token = intent.tokenOutSymbol ?? intent.tokenOut;
  const checks: Check[] = [];
  let failed: Check | undefined;
  for (const step of STEPS) {
    const check = step(intent, charter, state, token);
    checks.push(check);
    if (!check.pass) {
      failed = check;
      break;
    }
  }

  let verdict: Verdict;
  let explanation: string;
  if (!failed) {
    verdict = "allow";
    const size = intent.side === "sell" ? `selling for about ${formatAmount(intent.amountIn)} HBAR` : `${formatAmount(intent.amountIn)} HBAR`;
    explanation = `Allowed. ${token} is on the allowed list and ${size} is within the per-trade limit (${formatAmount(charter.maxTradeAmount)} HBAR) and the daily cap (${formatAmount(charter.dailyCapAmount)} HBAR).`;
  } else if (failed.name === ASK_CHECK) {
    verdict = "ask";
    explanation = `Needs your signature. ${failed.detail} Every other Charter rule passes.`;
  } else {
    verdict = "refuse";
    explanation = `Refused. ${failed.detail}`;
  }

  return {
    intentId: intent.id,
    verdict,
    checks,
    ...(failed ? { failedCheck: failed.name } : {}),
    charterHash: charter.hash,
    explanation,
  };
}
