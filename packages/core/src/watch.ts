// STUB (stage 3): signatures from docs/watch/contract.md §2.5–2.6. Stage 4 implements.
import type { Bar, NewsItem } from "./watch-sources.js";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

// §2.5 Pattern match, W4
export const MATCH_BARS = 48;
export const MATCH_MIN_MOVE_PCT = 1.5;
export const MATCH_MAX_DISTANCE_PP = 0.5;
export const MATCH_MAX_DISTANCE_REL = 0.25;
export const OUTCOME_MOVE_PCT = 1;
export const MATCH_MIN_SIMILAR = 6;
export const MATCH_MIN_EDGE = 0.15;
export const WILSON_Z = 1.96;
export const CONFIDENCE_HIGH = 0.7;
export const CONFIDENCE_MEDIUM = 0.55;
export type Direction = "fall" | "rise";
export type Confidence = "low" | "medium" | "high";
export interface PatternResult {
  passes: boolean;
  direction: Direction | null;
  reason: "too_few_bars" | "flat" | "too_few_similar" | "no_edge" | "pass";
  currentMovePct: number;
  maxDistance: number;
  similar: number;
  fell: number;
  rose: number;
  baseFell: number;
  baseRose: number;
  baseWindows: number;
  lowerBound: number | null;
  confidence: Confidence | null;
  horizon: "4h";
  since: string | null;
  matches: { at: string; distance: number; outcomePct: number }[];
}
export function wilsonLower(_k: number, _n: number, _z?: number): number {
  return ni("wilsonLower");
}
export function matchPattern(_bars: readonly Bar[]): PatternResult {
  return ni("matchPattern");
}

// §2.5 Backtest (the stage 4 gate report): matchPattern + decideAlert over every prefix from BACKTEST_FROM_BARS.
export const BACKTEST_FROM_BARS = 1500;
export interface BacktestAlert {
  at: string;
  session: string;
  direction: Direction;
  base: number;
  outcomePct: number | null;
  hit: boolean | null;
}
export interface BacktestResult {
  ticker: string;
  evaluations: number;
  passes: number;
  alerts: number;
  alertDays: number;
  maxAlertsPerDay: number;
  judged: number;
  hits: number;
  hitRate: number | null;
  baseRate: number | null;
  list: BacktestAlert[];
}
export function backtest(_bars: readonly Bar[], _opts?: { fromBars?: number }): BacktestResult {
  return ni("backtest");
}

// §2.6 Deciding an alert, W5
export const ALERT_RECENT_MS = 2 * 3_600_000;
export const ALERT_OPEN_GRACE_MIN = 30;
export const ALERT_EVERY_MS = 3_600_000;
export const ALERT_EXPIRY_MS = 3_600_000;
export const NEWS_MIN_STRENGTH = 2;
export const NEWS_MIN_SOURCES = 2;
export const WATCH_SELL_PCT = 25;
export const ALERT_MAX_HEADLINES = 3;
export type NewsLabel = "bad" | "neutral" | "good" | "unscored";
export interface ScoredItem extends NewsItem {
  storyId: string;
  label: NewsLabel | null;
  strength: number | null;
  reason: string | null;
}
export type WatchMove = { side: "sell"; pct: 25 } | { side: "buy"; eth: number } | null;
/** Why the news was not read this tick (null: it was). limit: the daily cost limit; error: the scorer failed; off: no LLM key. */
export type NewsUnread = null | "limit" | "error" | "off";
export type WatchAlertStatus = "pending" | "acted" | "failed" | "ignored" | "expired";
export interface DecideInput {
  now: string;
  symbol: string;
  tokenId: string;
  items: readonly ScoredItem[];
  pattern: PatternResult;
  newsUnread: NewsUnread;
  fromFixtures: boolean;
  recentAlerts: readonly { at: string; status: WatchAlertStatus; storyIds: string[] }[];
  holdingUnits: bigint;
  charter: { maxTradeAmount: number; dailyCapAmount: number; maxSlippageBps: number; bannedTokens: string[] };
  spentTodayEth: number;
  poolEth: number | null;
  buyCardSizesEth: readonly number[];
}
export interface Alert {
  direction: Direction;
  confidence: Confidence;
  trigger: "news" | "pattern" | "both";
  text: string;
  headlines: { title: string; publisher: string; url: string; at: string }[];
  move: WatchMove;
  storyIds: string[];
  expiresAt: string;
}
export interface AlertTrace {
  at: string;
  marketOpen: boolean;
  graceWindow: boolean;
  recentItems: number;
  bad: { sources: number; maxStrength: number };
  good: { sources: number; maxStrength: number };
  newsDirection: Direction | "conflict" | null;
  pattern: Pick<PatternResult, "passes" | "reason" | "direction" | "currentMovePct" | "similar" | "fell" | "rose" | "baseFell" | "baseRose" | "lowerBound">;
  suppressedBy: null | "market_closed" | "rate_limit" | "nothing_passed" | "conflict";
  moveWhy: string;
}
export function decideAlert(_i: DecideInput): { alert: Alert | null; trace: AlertTrace } {
  return ni("decideAlert");
}
/** ignored | acted | failed: decidedAt ?? createdAt; pending | expired: createdAt. */
export function recentAlertAt(_row: { status: WatchAlertStatus; createdAt: string; decidedAt: string | null }): string {
  return ni("recentAlertAt");
}
/** Round down to 8 decimal places. */
export function floor8(_x: number): number {
  return ni("floor8");
}
export interface WatchEvidence {
  pattern: Pick<PatternResult, "reason" | "currentMovePct" | "similar" | "fell" | "rose" | "baseFell" | "baseRose" | "lowerBound" | "since">;
  storyIds: string[];
  headlines: Alert["headlines"];
  recordedPubAt: Record<string, string>;
  newsUnread: NewsUnread;
}
