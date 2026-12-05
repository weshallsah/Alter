import type { CardMetrics, Verdict } from "@/lib/types";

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

export const frameOf = (r: { from: string; bucketMs: number; decisions?: unknown[]; series?: unknown[] }, n: number): Frame => ({
  from: Date.parse(r.from),
  bucketMs: r.bucketMs,
  n,
});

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
  other: "Other",
};
