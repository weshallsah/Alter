import type { CardMetrics, Verdict } from "@/lib/types";
import { tokensText } from "@/lib/vault-calls";

export type Range = "1h" | "24h" | "7d";
export const RANGES: { id: Range; label: string; spoken: string }[] = [
  { id: "1h", label: "1h", spoken: "the last hour" },
  { id: "24h", label: "24h", spoken: "the last 24 hours" },
  { id: "7d", label: "7d", spoken: "the last 7 days" },
];

export type VerdictCounts = Record<Verdict, number>;

export interface TickBucket {
  at: string;
  count: number;
  ms: number | null;
  vaults: number;
  decisions: number;
  errors: number;
  error?: string;
}

export interface ActivityCard {
  id: string;
  sentence: string;
  status: "armed" | "paused" | "pending_allow" | string;
  tokenId: string;
  symbol: string;
  metrics: CardMetrics;
  trades: number;
  refusedByRule: Record<string, number>;
}

export interface PriceSeries {
  tokenId: string;
  symbol: string;
  cardIds: string[];
  points: { at: string; price: number }[];
  fires: { at: string; verdict: Verdict; cardId: string }[];
}

/** GET /activity (apps/api/src/routes/activity.ts). */
export interface ActivityResponse {
  range: Range;
  bucketMs: number;
  from: string;
  to: string;
  heartbeat: {
    lastTickAt: string | null;
    avgMs: number | null;
    ticks: TickBucket[];
    errors: { at: string; error: string }[];
  };
  decisions: ({ bucket: string } & VerdictCounts)[];
  spend: {
    today: number;
    cap: number | null;
    perTrade: number | null;
    source: "vault" | "charter" | "none";
    resetsAt: string;
    series: { at: string; hbar: number }[];
  };
  prices: PriceSeries[];
  cards: ActivityCard[];
}

/** GET /network: totals across every vault, no identities. */
export interface NetworkResponse {
  range: Range;
  bucketMs: number;
  from: string;
  to: string;
  vaults: number;
  armedCards: number;
  ticks: number;
  ticksPerMin: number;
  decisions: VerdictCounts;
  decisionsPerMin: VerdictCounts;
  agentBalanceHbar: number | null;
  hcsMessages: number | null;
  lastTickAt: string | null;
  series: ({ bucket: string; ticks: number } & VerdictCounts)[];
}

/** The time axis every chart shares: equal buckets, the last one holding now. */
export interface Frame {
  from: number;
  bucketMs: number;
  n: number;
}

export const VERDICTS: { id: Verdict; label: string; word: string }[] = [
  { id: "allow", label: "Allowed", word: "allowed" },
  { id: "ask", label: "Asked you", word: "asked" },
  { id: "refuse", label: "Refused", word: "refused" },
];

/** Plain words for the Charter rule a refusal names. */
export const RULES: Record<string, string> = {
  paused: "Vault paused",
  token_banned: "Token banned",
  token_allowlisted: "Token not allowed",
  slippage: "Price moved too much",
  daily_cap: "Daily cap reached",
  per_trade_limit: "Over per-trade limit",
  onchain_rejected: "Blocked by your vault",
  other: "Other",
};

/** An allowed trade whose result Hedera hasn't confirmed yet (the worker's UNKNOWN): neither done nor refused. */
export type ShownVerdict = Verdict | "pending";

/**
 * The verdict a log row shows. A trade the Charter allowed but the vault contract rejected
 * (the agent key was revoked, say) did not happen, so it reads as refused, by the vault.
 */
export function shownVerdict(d: { event: string; verdict: Verdict; failedCheck: string | null; txStatus: string | null }): { verdict: ShownVerdict; rule: string | null } {
  if (d.event === "evaluated" && d.verdict === "allow" && d.txStatus === "UNKNOWN") return { verdict: "pending", rule: null };
  if (d.event === "evaluated" && d.verdict === "allow" && d.txStatus !== "SUCCESS") return { verdict: "refuse", rule: "onchain_rejected" };
  return { verdict: d.verdict, rule: d.verdict === "refuse" ? d.failedCheck : null };
}

/** The line under a log row: for a trade the vault refused, why the vault refused it, not the Charter's "allowed". */
export function shownExplanation(d: { event: string; verdict: Verdict; failedCheck: string | null; txStatus: string | null; explanation: string }): string {
  if (shownVerdict(d).rule !== "onchain_rejected") return d.explanation;
  const at = d.explanation.indexOf("Your vault refused it");
  const vault = at >= 0 ? d.explanation.slice(at).trim() : "Your vault refused the trade on-chain.";
  return `${vault} Your Charter would have allowed it.`;
}

const VAULT_REASONS: [string, (sym: string, amt: string) => string][] = [
  ["no longer holds its key", () => "Alter's key was revoked"],
  ["the vault is paused", () => "it is paused"],
  ["token is not allowed", (sym) => `${sym} isn't allowed in it`],
  ["per-trade limit", (_s, amt) => `${amt} HBAR is over its per-trade limit`],
  ["daily cap", () => "today's cap is used up"],
  ["does not hold enough of the token", (sym) => `it doesn't hold enough ${sym} to sell`],
  ["does not hold enough", () => "it doesn't hold enough HBAR"],
];

const num = (n: number) => String(Number(n.toFixed(8)));
const detailOf = (d: Pick<DecisionLike, "checks">, name: string) => d.checks.find((c) => c.name === name)?.detail ?? "";

interface DecisionLike {
  event: string;
  verdict: Verdict;
  failedCheck: string | null;
  txStatus: string | null;
  explanation: string;
  checks: { name: string; pass: boolean; detail: string }[];
  intent: { side?: "buy" | "sell"; amountIn: number; tokenAmount?: number | null; tokenOut: string; tokenOutSymbol: string | null };
}

/** One short line to the owner for a log row: what happened and why, in the second person. */
export function plainLine(d: DecisionLike): string {
  const sym = d.intent.tokenOutSymbol ?? d.intent.tokenOut;
  const amt = num(d.intent.amountIn);
  const sell = d.intent.side === "sell";
  // A sale is sized in tokens and measured, like a buy, in HBAR: "sold 5 SAUCE for about 2 HBAR".
  const did = sell ? `sold ${d.intent.tokenAmount != null ? `${tokensText(d.intent.tokenAmount)} ` : ""}${sym} for about ${amt} HBAR` : `bought ${amt} HBAR of ${sym}`;
  if (d.event === "approved") return `You signed. Alter ${did}.`;
  if (d.event === "rejected") return `You declined. Alter didn't ${sell ? "sell" : "buy"} ${sym}.`;
  const { verdict, rule } = shownVerdict(d);
  if (verdict === "pending") return "Pending: Alter is confirming this trade with Hedera.";
  if (verdict === "allow") return `Alter ${did}.`;
  if (verdict === "ask") {
    const limit = detailOf(d, "per_trade_limit").match(/per-trade limit is ([\d.]+) HBAR/)?.[1];
    return limit ? `Asked you: ${amt} HBAR is over your ${limit} HBAR per-trade limit.` : `Asked you: ${amt} HBAR is over your per-trade limit.`;
  }
  if (rule === "onchain_rejected") {
    const found = VAULT_REASONS.find(([key]) => d.explanation.includes(key));
    return found ? `Refused by your vault: ${found[1](sym, amt)}.` : "Refused by your vault.";
  }
  if (rule === "paused") return "Refused: you paused Alter.";
  if (rule === "token_banned") return `Refused: ${sym} is on your banned list.`;
  if (rule === "token_allowlisted") return `Refused: ${sym} isn't on your allowed list.`;
  if (rule === "daily_cap") {
    const cap = detailOf(d, "daily_cap").match(/daily cap of ([\d.]+) HBAR/)?.[1];
    return cap ? `Refused: ${amt} HBAR more would pass your ${cap} HBAR daily cap.` : `Refused: ${amt} HBAR more would pass your daily cap.`;
  }
  if (rule === "slippage") {
    const m = detailOf(d, "slippage").match(/slippage is ([\d.]+%); the Charter allows at most ([\d.]+%)/);
    return m ? `Refused: the price would move ${m[1]}, over your ${m[2]} limit.` : "Refused: the price would move too much.";
  }
  return "Refused by your Charter.";
}

/** The words after a refusal count, by rule: "1 by your vault", "2 at the daily cap". */
export const RULE_COUNTS: Record<string, string> = {
  paused: "while paused",
  token_banned: "banned token",
  token_allowlisted: "token not allowed",
  slippage: "price moved too much",
  daily_cap: "at the daily cap",
  per_trade_limit: "over the per-trade limit",
  onchain_rejected: "by your vault",
  other: "other",
};
