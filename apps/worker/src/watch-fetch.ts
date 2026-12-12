// STUB (stage 3): signatures from docs/watch/contract.md §5 (request budget). Stage 6 implements.
// Stage 4 exports FeedName from @alter/core; until then the stub spells it out so the worker still builds.
type FeedName = "google_news" | "yahoo_rss" | "reddit" | "hn";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export const WATCH_USER_AGENT = "AlterWatch/0.1 (testnet demo app)";
export const HOST_MIN_GAP_MS = 60_000;
export const FETCH_TIMEOUT_MS = 10_000;
export const REDDIT_BLOCK_MS = 3_600_000;

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;
export type FetchOutcome =
  | { ok: true; status: 200; text: string }
  | { ok: false; reason: "blocked" | "http" | "content_type" | "timeout" | "network"; status: number | null; detail: string };

/** At most one request per host per minGapMs (it waits via `sleep`); Reddit blocked for 60 min after a 403 or 429. */
export class HostBudget {
  constructor(_deps: { fetch: FetchLike; now: () => number; sleep: (ms: number) => Promise<void>; minGapMs?: number; timeoutMs?: number }) {
    ni("HostBudget");
  }
  get(_url: string, _expect: "xml" | "json"): Promise<FetchOutcome> {
    return ni("HostBudget.get");
  }
  lastSentAt(_host: string): number | null {
    return ni("HostBudget.lastSentAt");
  }
}

/** The URL for one feed and ticker, from the §5 budget table. */
export function feedUrl(_feed: FeedName | "yahoo_chart", _ticker: string, _range?: "1d" | "60d"): string {
  return ni("feedUrl");
}
