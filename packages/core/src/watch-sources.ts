// STUB (stage 3): signatures from docs/watch/contract.md §2.2–2.4. Stage 4 implements.
const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export type FeedName = "google_news" | "yahoo_rss" | "reddit" | "hn";
export interface NewsItem {
  feed: FeedName;
  itemId: string;
  ticker: string;
  title: string;
  url: string;
  publisher: string;
  sourceKey: string;
  pubAt: string;
}
export interface Bar {
  ticker: string;
  at: string;
  close: number;
  session: string;
}
export class SourceFormatError extends Error {}
export function parseGoogleNewsRss(_xml: string, _ticker: string, _now: Date): NewsItem[] {
  return ni("parseGoogleNewsRss");
}
export function parseYahooRss(_xml: string, _ticker: string, _now: Date): NewsItem[] {
  return ni("parseYahooRss");
}
export function parseRedditJson(_text: string, _ticker: string, _now: Date): NewsItem[] {
  return ni("parseRedditJson");
}
export function parseHnJson(_text: string, _ticker: string, _now: Date): NewsItem[] {
  return ni("parseHnJson");
}
export function parseYahooChart(_text: string, _ticker: string): { bars: Bar[]; lastPrice: number | null; previousClose: number | null } {
  return ni("parseYahooChart");
}
export function canonicalUrl(_u: string): string {
  return ni("canonicalUrl");
}
export function hostKey(_urlOrHost: string): string {
  return ni("hostKey");
}

// §2.3 Story clustering
export interface StoryRef {
  storyId: string;
  ticker: string;
  words: string[];
  firstPubAt: string;
}
export const STORY_SIMILARITY = 0.6;
export const STORY_WINDOW_MS = 6 * 3_600_000;
export function normalizeTitle(_title: string): string {
  return ni("normalizeTitle");
}
export function clusterStories(
  _items: readonly NewsItem[],
  _known: readonly StoryRef[],
): { assignments: { itemId: string; storyId: string }[]; stories: StoryRef[] } {
  return ni("clusterStories");
}

// §2.4 Independent sources
export function independentSources(_items: readonly { storyId: string; sourceKey: string }[]): number {
  return ni("independentSources");
}
