import { timeAgo } from "./client";
import type { Suggestion, SuggestionEvidence, TradeSide } from "./types";

// Words for the "Suggested by Alter" tile. Pure, so they are tested without rendering.

const DAY_MS = 86_400_000;

/** "Right 7 of 8 times in 30 days · median 2.4% higher 24 h later": what the rule did over past prices. */
export function evidenceLine(e: SuggestionEvidence, side: TradeSide): string {
  const days = Math.max(1, Math.round((Date.parse(e.to) - Date.parse(e.from)) / DAY_MS));
  const hours = Math.round(e.horizonMin / 60);
  const dir = side === "sell" ? "lower" : "higher";
  return `Right ${e.wins} of ${e.scored} times in ${days} day${days === 1 ? "" : "s"} · median ${e.medianMovePct}% ${dir} ${hours} h later`;
}

/** The line shown when there is nothing to suggest. */
export function emptyLine(lastRunAt: string | null, now: number = Date.now()): string {
  if (!lastRunAt) return "Alter has not looked yet. It checks the prices of your tokens every few hours.";
  return `Nothing to suggest right now. Alter last looked ${timeAgo(lastRunAt, now)} and found no rule that held up in past prices.`;
}

/**
 * The rows to show: suggestions the owner started accepting here stay (they left the server's list, but their
 * tray may still be open), then the server's list, less the ones dismissed here.
 */
export function shownSuggestions(server: Suggestion[], kept: Record<string, Suggestion>, hidden: ReadonlySet<string>): Suggestion[] {
  const ids = new Set(server.map((s) => s.id));
  return [...Object.values(kept).filter((s) => !ids.has(s.id)), ...server].filter((s) => !hidden.has(s.id));
}
