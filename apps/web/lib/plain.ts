import type { ApprovalRow, DecisionRow, Status } from "@/lib/types";

/**
 * Plain words for the screen. The code keeps its own names (Charter, card, ask, cap); the owner
 * reads these. Pure functions, so each sentence is tested.
 */

/** Network fees the owner account paid on this vault, measured on testnet (mirror node, Dec 2026). */
export const FEES = {
  /** pause, resume, set or remove the agent, one limit change, add or take out money */
  setting: "about 0.05 HBAR",
  /** signing a scheduled trade */
  sign: "about 0.02 HBAR",
  /** a trade the owner sends directly, or adding a token to the allowlist */
  big: "up to about 1.5 HBAR",
} as const;

/** Why a trade was refused, as the owner would say it. Keys are the check names in the decisions table. */
export const REFUSAL: Record<string, string> = {
  paused: "the agent is paused",
  token_banned: "you banned this token in your rules",
  token_allowlisted: "this token is not on the list it may buy",
  slippage: "the price would have moved more than your slippage limit allows",
  daily_cap: "it would go over your daily spending limit",
  per_trade_limit: "it is more than your per-trade limit",
  onchain_rejected: "the wallet contract refused it",
  unknown: "no reason was recorded",
};

const sym = (i: { tokenOutSymbol: string | null; tokenOut: string }) => i.tokenOutSymbol ?? i.tokenOut;
const num = (n: number) => String(Number(n.toFixed(4)));

/** "Price moved -0.65% in the last 1 min; …" → "the price fell 0.65% in 1 minute". Null when the reason has no price move. */
export function priceMove(reason: string): string | null {
  const m = /Price moved (-?\d+(?:\.\d+)?)% in the last (\d+(?:\.\d+)?) min/.exec(reason);
  if (!m) return null;
  const pct = Number(m[1]);
  const min = Number(m[2]);
  const window = min === 1 ? "a minute" : `${num(min)} minutes`;
  return `the price ${pct < 0 ? "fell" : "rose"} ${num(Math.abs(pct))}% in ${window}`;
}

/** Contract errors in plain words. */
function contractError(explanation: string): string {
  if (/NotAgent/.test(explanation)) return "the agent did not have access to the wallet at that moment";
  if (/Paused/i.test(explanation)) return "the wallet was paused";
  if (/DailyCap|daily/i.test(explanation)) return "it would go over the daily spending limit";
  if (/PerTrade|per-trade/i.test(explanation)) return "it was more than the per-trade limit";
  if (/NotAllowed|allowlist/i.test(explanation)) return "the token is not on the list it may buy";
  return "the wallet contract refused it";
}

/** One decision as a line in the timeline: what happened, and why. */
export function decisionSentence(d: DecisionRow): { text: string; tone: "ok" | "warn" | "bad" } {
  const amount = `${num(d.intent.amountIn)} HBAR of ${sym(d.intent)}`;
  const move = priceMove(d.intent.reason);
  const because = move ? ` because ${move}` : "";
  const failed = d.txStatus !== null && d.txStatus !== "SUCCESS";
  if (d.event === "approved") {
    return failed
      ? { text: `You approved buying ${amount}, but the trade did not go through: ${contractError(d.explanation)}.`, tone: "bad" }
      : { text: `You approved it: bought ${amount}${because}.`, tone: "ok" };
  }
  if (d.event === "rejected") return { text: `You rejected buying ${amount}. Nothing was bought.`, tone: "warn" };
  if (d.verdict === "allow") {
    if (failed) return { text: `Tried to buy ${amount}${because}, but ${contractError(d.explanation)}. Nothing was bought.`, tone: "bad" };
    if (d.txStatus === null) return { text: `Buying ${amount}${because}…`, tone: "ok" };
    return { text: `Bought ${amount}${because}.`, tone: "ok" };
  }
  if (d.verdict === "ask") return { text: `Asked you before buying ${amount}${because}: ${REFUSAL.per_trade_limit}.`, tone: "warn" };
  return { text: `Did not buy ${amount}: ${REFUSAL[d.failedCheck ?? "unknown"] ?? REFUSAL.unknown}. Nothing was sent.`, tone: "bad" };
}

/** A scheduled trade with no explicit expiry lapses 30 minutes after it is made (packages/chain schedule.ts). */
export const APPROVAL_LIFE_MS = 30 * 60_000;

/** When a pending request stops being signable. Null when it does not expire (no scheduled transaction). */
export function approvalExpiry(a: Pick<ApprovalRow, "createdAt" | "scheduleId">, now: number = Date.now()): { at: Date; minutesLeft: number } | null {
  if (!a.scheduleId) return null;
  const at = new Date(Date.parse(a.createdAt) + APPROVAL_LIFE_MS);
  return { at, minutesLeft: Math.max(0, Math.ceil((at.getTime() - now) / 60_000)) };
}

/** A pending request as sentences: what, how much, why, and until when. */
export function approvalSentence(a: ApprovalRow, perTradeLimit: number | null, now: number = Date.now()): { what: string; why: string; expires: string } {
  const move = priceMove(a.intent.reason);
  const limit = perTradeLimit !== null ? ` your ${num(perTradeLimit)} HBAR per-trade limit` : " your per-trade limit";
  const exp = approvalExpiry(a, now);
  const clock = exp ? exp.at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
  return {
    what: `Your agent wants to buy ${sym(a.intent)} with ${num(a.intent.amountIn)} HBAR.`,
    why: `${move ? `It's following your habit: ${move}. ` : ""}It needs your OK because ${num(a.intent.amountIn)} HBAR is more than${limit}.`,
    expires: !exp
      ? "This request waits until you answer."
      : exp.minutesLeft === 0
        ? "This request has expired and can no longer be approved. It will disappear shortly."
        : `If you don't answer, it expires in ${exp.minutesLeft} minute${exp.minutesLeft === 1 ? "" : "s"} (at ${clock}).`,
  };
}

/** Agent status in one word, with a short reason. */
export function agentStatus(s: Status | null): { word: "Active" | "Paused" | "Stopped" | "Connecting"; detail: string; tone: "ok" | "warn" | "bad" } {
  if (!s) return { word: "Connecting", detail: "Reading the agent's status…", tone: "warn" };
  const w = s.worker;
  if (!w) return { word: "Stopped", detail: "The agent has not started yet.", tone: "bad" };
  if (w.configured === false) return { word: "Stopped", detail: "The agent is not set up yet.", tone: "bad" };
  if (w.agentKey?.state === "revoked") return { word: "Stopped", detail: "You removed the agent's access.", tone: "bad" };
  if (w.agentKey?.state === "other") return { word: "Stopped", detail: "The agent's access belongs to another account.", tone: "bad" };
  if (w.secondsAgo > 30) return { word: "Stopped", detail: `The agent hasn't checked in for ${w.secondsAgo} seconds. Is it running?`, tone: "bad" };
  if (s.wallet?.paused) return { word: "Paused", detail: "You paused it. It buys nothing until you resume.", tone: "warn" };
  const n = w.armedCards ?? 0;
  return { word: "Active", detail: n === 0 ? "No habit is turned on, so it is only watching." : `Following ${n} habit${n === 1 ? "" : "s"}.`, tone: "ok" };
}

export interface FirstRunStep {
  key: "fund" | "limits" | "habit";
  label: string;
  hint: string;
  href: string;
  done: boolean;
}

/** The first-run checklist. Null while status is unknown, so it never flashes on and off. */
export function firstRunSteps(s: Status | null): FirstRunStep[] | null {
  if (!s || !s.wallet) return null;
  return [
    { key: "fund", label: "Add money to the wallet", hint: "The agent can only buy with money in its wallet.", href: "#move-funds", done: s.wallet.balanceHbar > 0 },
    { key: "limits", label: "Set your rules", hint: "How much it may spend per trade and per day, and what it may buy.", href: "#edit-rules", done: s.charter !== null },
    { key: "habit", label: "Turn on a habit", hint: "A habit is a buying rule; the agent follows only the ones you turn on.", href: "#habits", done: (s.worker?.armedCards ?? 0) > 0 },
  ];
}

/** An error message, followed by what to do next. */
export function withNextStep(message: string): string {
  if (/not reachable/i.test(message)) return `${message} Check your internet connection, or ask whoever runs Alter to start it, then reload the page.`;
  if (/mirror node|Could not read Hedera/i.test(message)) return `${message} Hedera's public data service is slow or down. The page tries again by itself every few seconds.`;
  if (/HTTP 5\d\d/.test(message)) return `${message} Something went wrong on Alter's server. Wait a moment and try again.`;
  if (/HTTP 4\d\d|validation|must be|Enter /i.test(message)) return `${message} Check what you entered and try again.`;
  if (/[.!?]$/.test(message) && /try again|reload|check/i.test(message)) return message;
  return `${message.replace(/[.!?]?$/, ".")} Try again in a moment; if it keeps happening, reload the page.`;
}
