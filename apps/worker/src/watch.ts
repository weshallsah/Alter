// STUB (stage 3): signatures from docs/watch/contract.md §5. Stage 6 implements.
// Stage 4 exports these from @alter/core (contract §2.2, §2.6); until then the stub spells them out so the worker
// still builds. Stage 6 replaces them with the @alter/core imports.
type FeedName = "google_news" | "yahoo_rss" | "reddit" | "hn";
type AlertTrace = { suppressedBy: null | "market_closed" | "rate_limit" | "nothing_passed" | "conflict"; [k: string]: unknown };
type DecideInput = { charter: { maxTradeAmount: number; dailyCapAmount: number; maxSlippageBps: number; bannedTokens: string[] } };
import type { Db } from "@alter/db";
import type { WatchConfig } from "./config.js";
import type { HostBudget } from "./watch-fetch.js";
import type { ScoreResult } from "./watch-score.js";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export interface WatchStock {
  symbol: string;
  tokenId: string;
  ticker: string;
}
export interface OwnerView {
  ownerAccountId: string;
  holdingUnits: bigint;
  charter: DecideInput["charter"];
  spentTodayEth: number;
  buyCardSizesEth: number[];
}
export interface WatchDeps {
  db: Db;
  config: WatchConfig;
  budget: HostBudget;
  stocks: readonly WatchStock[];
  score: (now: Date) => Promise<ScoreResult>;
  owners: (tokenId: string) => Promise<OwnerView[]>;
  poolEth: (tokenId: string) => Promise<number | null>;
  log: (line: string) => void;
}
export interface WatchTickResult {
  expired: number;
  pruned: { news: number; bars: number; spend: number } | null;
  fetched: { feed: FeedName | "yahoo_chart"; ticker: string; ok: boolean; items: number }[];
  inserted: { news: number; bars: number };
  score: ScoreResult | null;
  alerts: { inserted: number; skipped: number };
  traces: { ticker: string; ownerAccountId: string; tokenId: string; alert: boolean; trace: AlertTrace }[];
}
export function watchTick(_deps: WatchDeps, _now: Date): Promise<WatchTickResult> {
  return ni("watchTick");
}
export function startWatchLoop(_deps: WatchDeps, _opts: { signal: AbortSignal }): Promise<void> {
  return ni("startWatchLoop");
}
