// STUB (stage 3): signatures from docs/watch/contract.md §4.1–4.2. Stage 5 implements (the memory store and
// scoreOnce); stage 6 implements dbScoreStore on the llm_spend / news_items tables.
// Stage 5 adds @alter/llm (and zod) to the worker's dependencies and imports LlmProvider and LlmUsage from it;
// until then the stub spells out the same shapes (contract §4) so the worker still builds.
type LlmUsage = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
type LlmProvider = {
  parse(req: { model: string; maxTokens: number; prompt: string; schema: unknown; lowEffort: boolean }): Promise<{ parsed: unknown; stopReason: string; usage: LlmUsage }>;
};
import type { Db } from "@alter/db";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export const SCORE_MAX_STORIES = 20;
export const SCORE_MAX_TOKENS = 1_000;
export const SCORE_MAX_PROMPT_CHARS = 60_000;
export const SCORE_MAX_TRIES = 3;

export interface ScoreStory {
  storyId: string;
  ticker: string;
  company: string;
  /** ≤ 3. */
  titles: { title: string; publisher: string }[];
}
export interface StoryScore {
  storyId: string;
  label: "bad" | "neutral" | "good";
  strength: 0 | 1 | 2 | 3;
  reason: string;
}
export interface SpendRow {
  id: number;
  day: string;
  model: string;
  status: "reserved" | "ok" | "error";
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  error: string | null;
}
/** Where the scorer reads stories and keeps spend: the database in production, memory in the stage 5 tests. */
export interface ScoreStore {
  /** Up to `limit` stories with label null whose newest item has pub_at ≥ since, newest first. */
  pickStories(since: Date, limit: number): Promise<ScoreStory[]>;
  /** One transaction under pg_advisory_xact_lock(hashtext('llm_spend')): today = sum(cost_usd) for `day`;
   *  today + worstUsd > dailyUsd → { limit: true }; else insert a `reserved` row with cost_usd = worstUsd. */
  reserve(day: string, model: string, worstUsd: number, dailyUsd: number): Promise<{ id: number } | { limit: true; todayUsd: number }>;
  /** Update a reserved row: ok / error, the real usage (null keeps the tokens at 0), costUsd. */
  settle(id: number, s: { status: "ok" | "error"; usage: LlmUsage | null; costUsd: number; error?: string }): Promise<void>;
  /** One score per story: UPDATE … WHERE story_id = $1 for every item of the story; sets scored_at = at. */
  writeScores(scores: readonly StoryScore[], at: Date): Promise<void>;
  /** score_tries + 1 for every item of these stories; at maxTries, label = 'unscored'. */
  failTries(storyIds: readonly string[], maxTries: number): Promise<void>;
  /** sum(cost_usd) for `day`. */
  spentUsd(day: string): Promise<number>;
}
export interface MemoryStory extends ScoreStory {
  newestPubAt: string;
  label: "bad" | "neutral" | "good" | "unscored" | null;
  strength: number | null;
  reason: string | null;
  tries: number;
}
/** The in-memory ScoreStore (stage 5 tests and the stage 6 db-store parity test). */
export function createMemoryScoreStore(_stories: readonly MemoryStory[]): ScoreStore & { stories: MemoryStory[]; spend: SpendRow[] } {
  return ni("createMemoryScoreStore");
}
/** The ScoreStore on news_items and llm_spend (stage 6). */
export function dbScoreStore(_db: Db): ScoreStore {
  return ni("dbScoreStore");
}

export interface ScoreDeps {
  store: ScoreStore;
  provider: LlmProvider;
  /** WATCH_MODEL. */
  model: string;
  /** WATCH_DAILY_USD. */
  dailyUsd: number;
  log: (line: string) => void;
}
export interface ScoreResult {
  status: "scored" | "nothing_to_score" | "limit_reached" | "error";
  stories: number;
  scored: number;
  costUsd: number;
  /** Why this tick's W5 runs without the news: "limit" (limit_reached), "error" (error), else null. */
  newsUnread: "limit" | "error" | null;
  error?: string;
}
export function buildScorePrompt(_stories: readonly ScoreStory[]): string {
  return ni("buildScorePrompt");
}
/** One scoring call, in the §4.2 order. Throws UnknownModelError before any read or write. */
export function scoreOnce(_deps: ScoreDeps, _now: Date): Promise<ScoreResult> {
  return ni("scoreOnce");
}
