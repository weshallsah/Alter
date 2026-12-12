import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  canonicalUrl,
  clusterStories,
  hostKey,
  independentSources,
  normalizeTitle,
  parseGoogleNewsRss,
  parseHnJson,
  parseRedditJson,
  parseYahooChart,
  parseYahooRss,
  SourceFormatError,
  STORY_SIMILARITY,
  type Bar,
  type NewsItem,
} from "./watch-sources.js";

/** The call must throw SourceFormatError; any other error (a stub's "not implemented") is shown as it is. */
function throwsFormat(f: () => unknown) {
  let err: unknown = null;
  try {
    f();
  } catch (e) {
    err = e;
  }
  if (!(err instanceof SourceFormatError)) throw err instanceof Error ? err : new Error("expected SourceFormatError, nothing was thrown");
}


// Acceptance tests, docs/watch/contract.md §12 (watch-sources), green at stage 4.

const F = (name: string) => readFileSync(fileURLToPath(new URL(`./__fixtures__/watch/${name}`, import.meta.url)), "utf8");
/** The fixtures were recorded at 2026-12-12T18:26:55–18:27:13Z. */
const NOW = new Date("2026-12-12T18:27:13Z");
const GOOGLE = F("news/google-tsla.xml");
const YAHOO = F("news/yahoo-tsla.xml");
const HN = F("news/hn-tesla.json");
const google = () => parseGoogleNewsRss(GOOGLE, "TSLA", NOW);
const yahoo = () => parseYahooRss(YAHOO, "TSLA", NOW);

/** Raw `<item>` blocks of an RSS text, for fixture surgery. */
const rawItems = (xml: string) => xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
const words = (t: string) => new Set(normalizeTitle(t).split(" ").filter(Boolean));
const jaccard = (a: string, b: string) => {
  const A = words(a), B = words(b);
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / (A.size + B.size - inter);
};
const storyOf = (items: NewsItem[], known: Parameters<typeof clusterStories>[1] = []) => {
  const { assignments } = clusterStories(items, known);
  const map = new Map(assignments.map((a) => [a.itemId, a.storyId]));
  return (it: NewsItem) => map.get(it.itemId);
};

describe("Google News RSS", () => {
  it("reads all 100 items", () => {
    const items = google();
    expect(items).toHaveLength(100);
    for (const it of items) {
      expect(it.feed).toBe("google_news");
      expect(it.ticker).toBe("TSLA");
    }
  });
  it("item 0: publisher Yahoo Finance, sourceKey yahoo, suffix removed, itemId without the query", () => {
    const it0 = google()[0]!;
    expect(it0.publisher).toBe("Yahoo Finance");
    expect(it0.sourceKey).toBe("yahoo");
    expect(it0.title).toBe("TSLA Stock On Track For Worst Week In 4 Months: Wells Fargo Says Tesla Will Make $9 Per Robotaxi Trip In Future");
    expect(it0.url).toMatch(/^https:\/\/news\.google\.com\/rss\/articles\/.+\?oc=5$/);
    expect(it0.itemId).toBe(it0.url.replace(/\?oc=5$/, ""));
    expect(it0.pubAt).toBe("2026-12-11T17:38:49.000Z");
  });
  it("item 10: sourceKey tradingview (fr.tradingview.com)", () => {
    expect(google()[10]!.sourceKey).toBe("tradingview");
    expect(google()[10]!.publisher).toBe("TradingView");
  });
  it("item 7: title has no ' - Electrek', pubAt 2026-12-07T14:27:00.000Z", () => {
    const it7 = google()[7]!;
    expect(it7.title).toBe("Tesla (TSLA) stock crashes 10% as SpaceX merger talks collapse");
    expect(it7.title).not.toContain(" - Electrek");
    expect(it7.publisher).toBe("Electrek");
    expect(it7.sourceKey).toBe("electrek");
    expect(it7.pubAt).toBe("2026-12-07T14:27:00.000Z");
  });
  it("items 12, 26 and 78: fool, yahoo (ca.finance.yahoo.com), stocktradersdaily", () => {
    const items = google();
    expect(items[12]!.sourceKey).toBe("fool");
    expect(items[26]!.sourceKey).toBe("yahoo");
    expect(items[78]!.sourceKey).toBe("stocktradersdaily");
    expect(items[78]!.title).toBe("(TSLA) Investment Analysis and Advice (TSLA:CA)");
  });
  it("decodes entities and CDATA, and removes the suffix only when the title ends with exactly ' - ' + source", () => {
    const xml =
      `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>` +
      `<item><title>AT&amp;T &lt;b&gt; &quot;Q&quot; &#39;x&#39; &apos;y&apos; a&nbsp;b &#8217;&#x2019; - Pub</title>` +
      `<link>https://news.google.com/rss/articles/abc?oc=5</link><pubDate>Fri, 11 Dec 2026 17:38:49 GMT</pubDate>` +
      `<source url="https://www.example.com">Pub</source></item>` +
      `<item><title><![CDATA[Tesla & co   rally - Other]]></title>` +
      `<link>https://news.google.com/rss/articles/def?oc=5</link><pubDate>Fri, 11 Dec 2026 17:38:49 +0000</pubDate>` +
      `<source url="https://news.example.co.uk">Pub</source></item>` +
      `</channel></rss>`;
    const items = parseGoogleNewsRss(xml, "TSLA", NOW);
    expect(items).toHaveLength(2);
    expect(items[0]!.title).toBe(`AT&T <b> "Q" 'x' 'y' a b ’’`);
    expect(items[0]!.sourceKey).toBe("example");
    expect(items[1]!.title).toBe("Tesla & co rally - Other");
    expect(items[1]!.sourceKey).toBe("example");
    expect(items[1]!.pubAt).toBe("2026-12-11T17:38:49.000Z");
  });
  it("skips an item dated more than 5 minutes after now", () => {
    const parts = rawItems(GOOGLE);
    const future = parts[3]!.replace(/<pubDate>.*?<\/pubDate>/, "<pubDate>Sat, 12 Dec 2026 18:40:00 GMT</pubDate>");
    const items = parseGoogleNewsRss(GOOGLE.replace(parts[3]!, future), "TSLA", NOW);
    expect(items).toHaveLength(99);
    // 4 minutes ahead is still kept.
    const near = parts[3]!.replace(/<pubDate>.*?<\/pubDate>/, "<pubDate>Sat, 12 Dec 2026 18:31:00 GMT</pubDate>");
    expect(parseGoogleNewsRss(GOOGLE.replace(parts[3]!, near), "TSLA", NOW)).toHaveLength(100);
  });
  it("skips, never throws on, an item with no title, no link or a bad date", () => {
    const parts = rawItems(GOOGLE);
    const noTitle = parts[3]!.replace(/<title>.*?<\/title>/, "");
    const noLink = parts[4]!.replace(/<link>.*?<\/link>/, "");
    const badDate = parts[5]!.replace(/<pubDate>.*?<\/pubDate>/, "<pubDate>not a date</pubDate>");
    const xml = GOOGLE.replace(parts[3]!, noTitle).replace(parts[4]!, noLink).replace(parts[5]!, badDate);
    expect(parseGoogleNewsRss(xml, "TSLA", NOW)).toHaveLength(97);
  });
  it("throws SourceFormatError when there is no <rss>/<channel>", () => {
    throwsFormat(() => parseGoogleNewsRss("<html><body>blocked</body></html>", "TSLA", NOW));
  });
});

describe("Yahoo RSS", () => {
  it("reads 17 items, publisher from the link host", () => {
    const items = yahoo();
    expect(items).toHaveLength(17);
    expect(items.every((i) => i.feed === "yahoo_rss" && i.ticker === "TSLA")).toBe(true);
    expect(items[5]!.publisher).toBe("fool.com");
    expect(items[5]!.sourceKey).toBe("fool");
    expect(items[2]!.publisher).toBe("finance.yahoo.com");
    expect(items[2]!.sourceKey).toBe("yahoo");
    expect(items[1]!.publisher).toBe("tikr.com");
    expect(items[1]!.sourceKey).toBe("tikr");
  });
  it("removes .tsrc=rss (and utm_*) from itemId, keeps other params, decodes &amp;", () => {
    const items = yahoo();
    for (const it of items) expect(it.itemId).not.toContain(".tsrc");
    expect(items[5]!.itemId).toBe(
      "https://www.fool.com/investing/2026/12/12/tesla-stock-split-watch-its-been-more-than-4-years-since-the-last-one-heres-what-would-have-to-happen-for-the-next/",
    );
    expect(items[1]!.itemId).toBe(
      "https://www.tikr.com/blog/the-bid-that-carried-this-stock-for-six-weeks-is-gone-tesla-sinks-11-in-a-month-as-spacex-talks-end?ref=yahoofinance&tlnk=yf-261212-6w225rw4",
    );
    expect(items[16]!.itemId).toBe("https://www.marketbeat.com/articles/marketbeat-week-in-review-2026-12-7-12-11/");
    expect(items[1]!.url).not.toContain("&amp;");
  });
  it("parses +0000 dates", () => {
    expect(yahoo()[0]!.pubAt).toBe("2026-12-12T17:36:08.000Z");
    expect(yahoo()[16]!.pubAt).toBe("2026-12-12T12:00:00.000Z");
  });
});

describe("Hacker News (Algolia)", () => {
  it("keeps all 25 hits (each title names Tesla), sourceKey hn", () => {
    const items = parseHnJson(HN, "TSLA", NOW);
    expect(items).toHaveLength(25);
    for (const it of items) {
      expect(it.feed).toBe("hn");
      expect(it.sourceKey).toBe("hn");
      expect(it.publisher).toBe("Hacker News");
      expect(it.itemId).toMatch(/^hn:\d+$/);
    }
    expect(items.find((i) => i.itemId === "hn:50861630")!.pubAt).toBe("2026-12-12T01:28:16.000Z");
  });
  it("a hit with no url gets the HN item link", () => {
    const j = JSON.parse(HN) as { hits: Record<string, unknown>[] };
    delete j.hits[0]!.url;
    j.hits[1]!.url = null;
    const items = parseHnJson(JSON.stringify(j), "TSLA", NOW);
    expect(items).toHaveLength(25);
    expect(items.find((i) => i.itemId === "hn:50861630")!.url).toBe("https://news.ycombinator.com/item?id=50861630");
    expect(items.find((i) => i.itemId === "hn:50852264")!.url).toBe("https://news.ycombinator.com/item?id=50852264");
  });
  it("drops a hit whose title neither mentions the ticker nor names the company", () => {
    const j = JSON.parse(HN) as { hits: Record<string, unknown>[] };
    j.hits[0]!.title = "Rivian ships a new truck";
    expect(parseHnJson(JSON.stringify(j), "TSLA", NOW)).toHaveLength(24);
  });
  it("throws SourceFormatError when there are no hits", () => {
    throwsFormat(() => parseHnJson(JSON.stringify({ nbHits: 0 }), "TSLA", NOW));
  });
});

describe("Reddit JSON", () => {
  it("the recorded 403 is an HTML page → SourceFormatError", () => {
    // The 403 body was not kept (news/STATUS.md); this is a block page of the same kind (text/html).
    const blocked = "<!DOCTYPE html><html><head><title>Blocked</title></head><body>whoa there, pardner!</body></html>";
    throwsFormat(() => parseRedditJson(blocked, "TSLA", NOW));
  });
  it("JSON with no data.children → SourceFormatError", () => {
    throwsFormat(() => parseRedditJson(JSON.stringify({ kind: "Listing", data: {} }), "TSLA", NOW));
  });
});

describe("Yahoo chart", () => {
  for (const t of ["TSLA", "AAPL", "NVDA"]) {
    it(`${t} 5m 60d → 4,625 regular-hours bars (2 at 21:00Z and 19 nulls dropped)`, () => {
      const { bars, previousClose } = parseYahooChart(F(`bars/${t}-5m-60d.json`), t);
      expect(bars).toHaveLength(4625);
      expect(bars.every((b) => b.ticker === t && b.close > 0)).toBe(true);
      expect(bars.some((b) => b.at.endsWith("T21:00:00.000Z"))).toBe(false);
      const gap = bars.filter((b) => b.at >= "2026-11-05T17:15:00.000Z" && b.at <= "2026-11-05T18:45:00.000Z");
      expect(gap).toHaveLength(0);
      expect(bars[0]!.at).toBe("2026-09-18T13:30:00.000Z");
      expect(bars[0]!.session).toBe("2026-09-18");
      expect(new Set(bars.map((b) => b.session)).size).toBe(60);
      expect(previousClose).toBe((JSON.parse(F(`bars/${t}-5m-60d.json`)) as { chart: { result: { meta: { chartPreviousClose: number } }[] } }).chart.result[0]!.meta.chartPreviousClose);
    });
  }
  it("TSLA 1m 1d → 390 bars, lastPrice 349.1700134277344, previousClose 347.87", () => {
    const r = parseYahooChart(F("bars/TSLA-1m-1d.json"), "TSLA");
    expect(r.bars).toHaveLength(390);
    expect(r.lastPrice).toBe(349.1700134277344);
    expect(r.previousClose).toBe(347.87);
    expect(r.bars.every((b) => b.session === "2026-12-11")).toBe(true);
  });
  it("falls back to currentTradingPeriod.regular, then to isUsMarketOpen, when tradingPeriods is missing", () => {
    const j = JSON.parse(F("bars/TSLA-1m-1d.json")) as { chart: { result: { meta: Record<string, unknown> }[] } };
    delete j.chart.result[0]!.meta.tradingPeriods;
    expect(parseYahooChart(JSON.stringify(j), "TSLA").bars).toHaveLength(390);
    delete j.chart.result[0]!.meta.currentTradingPeriod;
    expect(parseYahooChart(JSON.stringify(j), "TSLA").bars).toHaveLength(390);
  });
  it("reads the close array by key name, whatever the key order", () => {
    const j = JSON.parse(F("bars/TSLA-1m-1d.json")) as { chart: { result: { indicators: { quote: Record<string, unknown>[] } }[] } };
    const q = j.chart.result[0]!.indicators.quote[0]!;
    const reordered: Record<string, unknown> = { close: q.close };
    for (const k of Object.keys(q).reverse()) if (k !== "close") reordered[k] = q[k];
    j.chart.result[0]!.indicators.quote[0] = reordered;
    expect(parseYahooChart(JSON.stringify(j), "TSLA").lastPrice).toBe(349.1700134277344);
  });
  it("chart.error set → SourceFormatError; no result → SourceFormatError", () => {
    throwsFormat(() => parseYahooChart(JSON.stringify({ chart: { result: null, error: { code: "Not Found", description: "No data found" } } }), "TSLA"));
    throwsFormat(() => parseYahooChart(JSON.stringify({ chart: { result: [], error: null } }), "TSLA"));
    throwsFormat(() => parseYahooChart("<html></html>", "TSLA"));
  });
});

describe("segments match the 60d files", () => {
  const cases: [string, string][] = [
    ["segment-tsla-drop", "TSLA"],
    ["segment-aapl-dip-rebound", "AAPL"],
    ["segment-quiet", "AAPL"],
    ["segment-aapl-pass", "AAPL"],
  ];
  for (const [seg, t] of cases) {
    it(`${seg} = 145 consecutive parsed ${t} bars (closes to 4 dp)`, () => {
      const segment = JSON.parse(F(`bars/${seg}.json`)) as { ticker: string; bars: { at: string; close: number }[] };
      expect(segment.ticker).toBe(t);
      expect(segment.bars).toHaveLength(145);
      const bars: Bar[] = parseYahooChart(F(`bars/${t}-5m-60d.json`), t).bars;
      const start = bars.findIndex((b) => b.at === segment.bars[0]!.at);
      expect(start).toBeGreaterThanOrEqual(0);
      for (let k = 0; k < 145; k++) {
        const b = bars[start + k]!;
        expect(b.at).toBe(segment.bars[k]!.at);
        expect(Math.abs(b.close - segment.bars[k]!.close)).toBeLessThan(0.00006);
      }
    });
  }
});

describe("hostKey", () => {
  const table: [string, string][] = [
    ["finance.yahoo.com", "yahoo"],
    ["ca.finance.yahoo.com", "yahoo"],
    ["https://finance.yahoo.com/energy/articles/x.html", "yahoo"],
    ["fr.tradingview.com", "tradingview"],
    ["https://fr.tradingview.com", "tradingview"],
    ["www.fool.com", "fool"],
    ["news.stocktradersdaily.com", "stocktradersdaily"],
    ["electrek.co", "electrek"],
    ["https://electrek.co", "electrek"],
    ["https://www.bbc.co.uk/news", "bbc"],
    ["www.afr.com.au", "afr"],
    ["WWW.Fool.COM", "fool"],
  ];
  for (const [input, want] of table) it(`${input} → ${want}`, () => expect(hostKey(input)).toBe(want));
});

describe("canonicalUrl", () => {
  it("drops the fragment and .tsrc, oc, utm_* params; keeps the rest", () => {
    expect(canonicalUrl("https://www.fool.com/a/b/?.tsrc=rss#top")).toBe("https://www.fool.com/a/b/");
    expect(canonicalUrl("https://x.com/p?ref=yf&utm_source=y&utm_medium=z&.tsrc=rss&oc=5")).toBe("https://x.com/p?ref=yf");
  });
  it("google news: drops the whole query", () => {
    expect(canonicalUrl("https://news.google.com/rss/articles/CBMiabc?oc=5&hl=en")).toBe("https://news.google.com/rss/articles/CBMiabc");
  });
});

describe("normalizeTitle", () => {
  it("lowercases, drops punctuation, stop words and 1-letter words", () => {
    expect(normalizeTitle("Tesla (TSLA) stock crashes 10% as SpaceX merger talks collapse")).toBe("tesla tsla stock crashes 10 spacex merger talks collapse");
    expect(normalizeTitle("It's the  Café of A Tesla")).toBe("cafe tesla");
  });
});

describe("story clustering", () => {
  it("syndicated story: google items 0 and 10 share one storyId; independentSources → 1", () => {
    const items = google();
    const pair = [items[0]!, items[10]!];
    const story = storyOf(pair);
    expect(story(pair[0]!)).toBeDefined();
    expect(story(pair[0]!)).toBe(story(pair[1]!));
    expect(story(pair[0]!)!.startsWith("TSLA:")).toBe(true);
    expect(independentSources(pair.map((i) => ({ storyId: story(i)!, sourceKey: i.sourceKey })))).toBe(1);
  });
  it("cross-feed: yahoo item 5 and google item 12 (The Motley Fool) share one storyId", () => {
    const pair = [yahoo()[5]!, google()[12]!];
    const story = storyOf(pair);
    expect(story(pair[0]!)).toBeDefined();
    expect(story(pair[0]!)).toBe(story(pair[1]!));
  });
  it("job 1: google items 7 and 9 are 2 stories (Jaccard < 0.6); independentSources → 2", () => {
    const items = google();
    const pair = [items[7]!, items[9]!];
    expect(jaccard(pair[0]!.title, pair[1]!.title)).toBeLessThan(STORY_SIMILARITY);
    const story = storyOf(pair);
    expect(story(pair[0]!)).not.toBe(story(pair[1]!));
    expect(independentSources(pair.map((i) => ({ storyId: story(i)!, sourceKey: i.sourceKey })))).toBe(2);
  });
  it("joins a known story, returns only new stories, and never joins one more than 6 h away", () => {
    const items = google();
    const first = clusterStories([items[0]!], []);
    expect(first.stories).toHaveLength(1);
    const known = first.stories;
    const again = clusterStories([items[10]!], known);
    expect(again.assignments).toEqual([{ itemId: items[10]!.itemId, storyId: known[0]!.storyId }]);
    expect(again.stories).toEqual([]);
    const late = { ...items[10]!, itemId: "https://example.com/late", pubAt: "2026-12-12T00:00:00.000Z" }; // 6 h 21 min later
    const out = clusterStories([late], known);
    expect(out.assignments[0]!.storyId).not.toBe(known[0]!.storyId);
    expect(out.assignments[0]!.storyId).toBe("TSLA:https://example.com/late");
  });
});

describe("independentSources", () => {
  it("syndicated story (1 story, yahoo + tradingview) → 1", () => {
    expect(independentSources([{ storyId: "S", sourceKey: "yahoo" }, { storyId: "S", sourceKey: "tradingview" }])).toBe(1);
  });
  it("job 1 (2 stories, electrek and siliconangle) → 2", () => {
    expect(independentSources([{ storyId: "A", sourceKey: "electrek" }, { storyId: "B", sourceKey: "siliconangle" }])).toBe(2);
  });
  it("2 stories, both hn → 1", () => {
    expect(independentSources([{ storyId: "A", sourceKey: "hn" }, { storyId: "B", sourceKey: "hn" }])).toBe(1);
  });
  it("A{x}, B{x}, C{y, z} → 2", () => {
    expect(
      independentSources([
        { storyId: "A", sourceKey: "x" },
        { storyId: "B", sourceKey: "x" },
        { storyId: "C", sourceKey: "y" },
        { storyId: "C", sourceKey: "z" },
      ]),
    ).toBe(2);
  });
  it("no items → 0", () => {
    expect(independentSources([])).toBe(0);
  });
});
