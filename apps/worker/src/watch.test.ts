import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { readWatchConfig, type WatchConfig } from "./config.js";
import { injectFixtures } from "./watch-inject.js";
import { feedUrl, HostBudget, WATCH_USER_AGENT, type FetchLike } from "./watch-fetch.js";
import { watchTick, type OwnerView, type WatchDeps } from "./watch.js";

// Acceptance tests, docs/watch/contract.md §12 (worker watch), green at stage 6.

const FIXTURES = fileURLToPath(new URL("../../../packages/core/src/__fixtures__/watch/", import.meta.url));
const F = (name: string) => readFileSync(`${FIXTURES}${name}`, "utf8");
const MIN = 60_000;
const HOUR = 60 * MIN;
/** Monday 2026-12-14 11:00 New York: the market is open. */
const NOW = new Date("2026-12-14T16:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const TSLA_TOKEN = "0xcac85009c63e8685256cb729fffbba85830047ef";
const A = "0x00000000000000000000000000000000000000d1";
const B = "0x00000000000000000000000000000000000000d2";

describe("readWatchConfig", () => {
  it("defaults: 5 minutes, Haiku, $0.50 a day, fixtures off; scoring only with an LLM key", () => {
    const c = readWatchConfig({}) as WatchConfig;
    expect(c).toMatchObject({ intervalMs: 300_000, model: "claude-haiku-5-5", dailyUsd: 0.5, scoring: false, fixtures: false, fixtureOwner: null });
    expect((readWatchConfig({ LLM_API_KEY: "SENTINEL_LLM_API_KEY" }) as WatchConfig).scoring).toBe(true);
  });
  it("bad numbers fall back to the defaults; WATCH_MODEL and the fixture owner are read", () => {
    const c = readWatchConfig({ WATCH_INTERVAL_MS: "-5", WATCH_DAILY_USD: "abc", WATCH_MODEL: "claude-haiku-5-5", WATCH_FIXTURES: "1", WATCH_FIXTURE_OWNER: A.toUpperCase().replace("0X", "0x") }) as WatchConfig;
    expect(c).toMatchObject({ intervalMs: 300_000, dailyUsd: 0.5, fixtures: true, fixtureOwner: A });
  });
  it("WATCH_FIXTURES=1 without WATCH_FIXTURE_OWNER is an error; no key value is ever returned", () => {
    expect(readWatchConfig({ WATCH_FIXTURES: "1" })).toEqual({ error: "WATCH_FIXTURES=1 needs WATCH_FIXTURE_OWNER." });
    const c = readWatchConfig({ LLM_API_KEY: "SENTINEL_LLM_API_KEY", AGENT_KEY: "SENTINEL_AGENT_KEY" });
    expect(JSON.stringify(c)).not.toMatch(/SENTINEL/);
  });
});

/** A fake network: answers by host, records when each request was sent on the fake clock. */
function fakeNet(answer: (url: URL) => { status: number; type: string; body: string } | "timeout") {
  const clock = { t: NOW.getTime() };
  const sent: { host: string; at: number; ua: string | undefined; url: string }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    sent.push({ host: u.host, at: clock.t, ua: init.headers["User-Agent"] ?? init.headers["user-agent"], url });
    const a = answer(u);
    if (a === "timeout") {
      // The budget's timeout aborts the signal; the fake never answers before that.
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    }
    return { status: a.status, headers: { get: (n: string) => (n.toLowerCase() === "content-type" ? a.type : null) }, text: async () => a.body };
  };
  const budget = () =>
    new HostBudget({
      fetch,
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      timeoutMs: 50,
    });
  return { clock, sent, fetch, budget };
}
const XML = "application/xml; charset=utf-8";
const JSON_T = "application/json;charset=utf-8";
/** The recorded feeds (TSLA), and the recorded 403 for Reddit. */
const recorded = (u: URL) => {
  if (u.host === "news.google.com") return { status: 200, type: XML, body: F("news/google-tsla.xml") };
  if (u.host === "feeds.finance.yahoo.com") return { status: 200, type: XML, body: F("news/yahoo-tsla.xml") };
  if (u.host === "www.reddit.com") return { status: 403, type: "text/html", body: "<html><body>blocked</body></html>" };
  if (u.host === "hn.algolia.com") return { status: 200, type: JSON_T, body: F("news/hn-tesla.json") };
  if (u.host === "query1.finance.yahoo.com") return { status: 200, type: JSON_T, body: F("bars/TSLA-5m-60d.json") };
  return { status: 404, type: "text/plain", body: "" };
};

describe("HostBudget", () => {
  it("never sends two requests to one host less than 60 s apart; other hosts do not wait", async () => {
    const net = fakeNet(recorded);
    const b = net.budget();
    await b.get(feedUrl("google_news", "TSLA"), "xml");
    await b.get(feedUrl("hn", "TSLA"), "json");
    await b.get(feedUrl("google_news", "AAPL"), "xml");
    await b.get(feedUrl("google_news", "NVDA"), "xml");
    const google = net.sent.filter((s) => s.host === "news.google.com").map((s) => s.at);
    expect(google).toHaveLength(3);
    for (let i = 1; i < google.length; i++) expect(google[i]! - google[i - 1]!).toBeGreaterThanOrEqual(60_000);
    expect(net.sent.find((s) => s.host === "hn.algolia.com")!.at).toBe(NOW.getTime());
    expect(b.lastSentAt("news.google.com")).toBe(google[2]);
  });

  it("sends the app's user agent and nothing personal", async () => {
    const net = fakeNet(recorded);
    await net.budget().get(feedUrl("hn", "TSLA"), "json");
    expect(net.sent[0]!.ua).toBe(WATCH_USER_AGENT);
    expect(WATCH_USER_AGENT).toBe("AlterWatch/0.1 (testnet demo app)");
  });

  it("a 403 is a failure with its status; Reddit is then not asked for 60 minutes", async () => {
    const net = fakeNet(recorded);
    const b = net.budget();
    expect(await b.get(feedUrl("reddit", "TSLA"), "json")).toMatchObject({ ok: false, reason: "http", status: 403 });
    net.clock.t += 30 * MIN;
    expect(await b.get(feedUrl("reddit", "AAPL"), "json")).toMatchObject({ ok: false, reason: "blocked" });
    expect(net.sent.filter((s) => s.host === "www.reddit.com")).toHaveLength(1);
    net.clock.t += 31 * MIN;
    await b.get(feedUrl("reddit", "NVDA"), "json");
    expect(net.sent.filter((s) => s.host === "www.reddit.com")).toHaveLength(2);
  });

  it("a wrong content type and a timeout are failures, not throws", async () => {
    const net = fakeNet((u) => (u.host === "hn.algolia.com" ? "timeout" : { status: 200, type: "text/html", body: "<html/>" }));
    const b = net.budget();
    expect(await b.get(feedUrl("google_news", "TSLA"), "xml")).toMatchObject({ ok: false, reason: "content_type" });
    expect(await b.get(feedUrl("hn", "TSLA"), "json")).toMatchObject({ ok: false, reason: "timeout" });
  });

  it("feedUrl follows the §5 table", () => {
    expect(feedUrl("google_news", "TSLA")).toBe("https://news.google.com/rss/search?q=TSLA+stock&hl=en-US&gl=US&ceid=US:en");
    expect(feedUrl("yahoo_rss", "AAPL")).toBe("https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL&region=US&lang=en-US");
    expect(feedUrl("reddit", "NVDA")).toBe("https://www.reddit.com/r/stocks+wallstreetbets+NVDA/search.json?q=NVDA&restrict_sr=1&sort=new&limit=25");
    expect(feedUrl("hn", "TSLA")).toBe("https://hn.algolia.com/api/v1/search_by_date?query=Tesla&tags=story&hitsPerPage=25");
    expect(feedUrl("yahoo_chart", "TSLA", "60d")).toBe("https://query1.finance.yahoo.com/v8/finance/chart/TSLA?interval=5m&range=60d");
    expect(feedUrl("yahoo_chart", "TSLA", "1d")).toBe("https://query1.finance.yahoo.com/v8/finance/chart/TSLA?interval=5m&range=1d");
  });
});

describe("watchTick (database)", () => {
  let db: TestDatabase | null = null;
  afterEach(async () => {
    await db?.drop();
    db = null;
  });
  const ws = schema as unknown as Record<string, any>;
  async function setup(config: Partial<WatchConfig> = {}) {
    for (const t of ["newsItems", "realBars", "watchAlerts", "watchSources", "llmSpend"]) {
      if (!ws[t]) throw new Error(`not implemented: schema.${t} (contract §3, stage 6)`);
    }
    db = await createTestDatabase();
    const net = fakeNet(recorded);
    const logs: string[] = [];
    const owner = (ownerAccountId: string): OwnerView => ({
      ownerAccountId,
      holdingUnits: 10n ** 18n,
      charter: { maxTradeAmount: 0.01, dailyCapAmount: 0.1, maxSlippageBps: 100, bannedTokens: [] },
      spentTodayEth: 0,
      buyCardSizesEth: [],
    });
    const deps: WatchDeps = {
      db: db.db,
      config: { intervalMs: 300_000, model: "claude-haiku-5-5", dailyUsd: 0.5, scoring: true, fixtures: false, fixtureOwner: null, demoTokensFile: "unused", ...config },
      budget: net.budget(),
      stocks: [{ symbol: "tTSLA", tokenId: TSLA_TOKEN, ticker: "TSLA" }],
      score: async () => ({ status: "nothing_to_score", stories: 0, scored: 0, costUsd: 0, newsUnread: null }),
      owners: async () => [owner(A), owner(B)],
      poolEth: async () => 0.0207,
      log: (l) => logs.push(l),
    };
    return { db: db.db, deps, net, logs };
  }
  /** Job 1's two bad stories from two publishers, already scored, published 30 and 20 minutes before NOW. */
  const badNews = (origin: "live" | "fixture" = "live") =>
    [
      { itemId: "job1-a", publisher: "Electrek", sourceKey: "electrek", title: "Tesla stock crashes 10% as SpaceX merger talks collapse", min: 30 },
      { itemId: "job1-b", publisher: "SiliconANGLE", sourceKey: "siliconangle", title: "SpaceX, Tesla end merger talks after price disagreements", min: 20 },
    ].map((x) => ({
      ticker: "TSLA",
      feed: "google_news",
      itemId: x.itemId,
      publisher: x.publisher,
      sourceKey: x.sourceKey,
      url: `https://news.google.com/rss/articles/${x.itemId}`,
      title: x.title,
      pubAt: new Date(NOW.getTime() - x.min * MIN),
      storyId: `TSLA:${x.itemId}`,
      origin,
      label: "bad",
      strength: 3,
      reason: "Merger collapsed.",
      scoredAt: NOW,
    }));
  const alertsOf = async (d: any, owner?: string) => (await d.select().from(ws.watchAlerts)).filter((r: any) => !owner || r.ownerAccountId === owner);

  it("a 403 from Reddit marks watch_sources degraded and the tick goes on with the other feeds", async () => {
    const { db, deps } = await setup();
    const r = await watchTick(deps, NOW);
    expect(r.fetched.find((f) => f.feed === "reddit")).toMatchObject({ ok: false });
    expect(r.fetched.find((f) => f.feed === "google_news")).toMatchObject({ ok: true });
    expect(r.inserted.news).toBeGreaterThan(0);
    expect(r.inserted.bars).toBeGreaterThan(0);
    const [reddit] = (await db.select().from(ws.watchSources)).filter((s: any) => s.feed === "reddit");
    expect(reddit).toMatchObject({ ticker: "TSLA", status: "degraded", httpStatus: 403 });
    expect(reddit.detail).not.toMatch(/<html/i);
  });

  it("one alert per owner per stock per hour, under two ticks", async () => {
    const { db, deps } = await setup();
    await db.insert(ws.newsItems).values(badNews());
    const first = await watchTick(deps, NOW);
    const second = await watchTick(deps, later(5 * MIN));
    expect(first.alerts.inserted).toBe(2);
    expect(second.alerts.inserted).toBe(0);
    expect(await alertsOf(db, A)).toHaveLength(1);
    expect(await alertsOf(db, B)).toHaveLength(1);
    const [a] = await alertsOf(db, A);
    expect(a).toMatchObject({ tokenId: TSLA_TOKEN, tokenSymbol: "tTSLA", ticker: "TSLA", direction: "fall", trigger: "news", status: "pending", origin: "live" });
    expect(a.expiresAt.getTime()).toBe(NOW.getTime() + HOUR);
    // The tick's clock, never the database's: created_at is the `now` the tick was given.
    expect(a.createdAt.getTime()).toBe(NOW.getTime());
    // Every owner's decision is traced, also when no alert is made.
    expect(second.traces.map((t) => t.trace.suppressedBy)).toEqual(["rate_limit", "rate_limit"]);
  });

  it("pending → expired after 1 h", async () => {
    const { db, deps } = await setup();
    await db.insert(ws.newsItems).values(badNews());
    await watchTick(deps, NOW);
    const r = await watchTick(deps, later(HOUR + MIN));
    expect(r.expired).toBe(2);
    expect((await alertsOf(db)).map((x: any) => x.status)).toEqual(["expired", "expired"]);
  });

  it("an owner's Ignore 10 minutes ago keeps Watch quiet about that stock, even though the alert is 70 minutes old", async () => {
    const { db, deps } = await setup();
    await db.insert(ws.newsItems).values(badNews());
    await watchTick(deps, NOW);
    const [a] = await alertsOf(db, A);
    // Ignored at NOW + 60 min; the next tick at NOW + 70 min must not alert A again, whatever the news.
    await db.update(ws.watchAlerts).set({ status: "ignored", decidedAt: later(60 * MIN) }).where(eq(ws.watchAlerts.id, a.id));
    await db.insert(ws.newsItems).values(badNews().map((n) => ({ ...n, itemId: `${n.itemId}-2`, storyId: `${n.storyId}-2`, pubAt: later(65 * MIN) })));
    const r = await watchTick(deps, later(70 * MIN));
    expect(r.traces.find((t) => t.ownerAccountId === A)!.trace.suppressedBy).toBe("rate_limit");
  });

  it("WATCH_FIXTURES=0 ignores fixture rows; =1 sends fixture alerts to WATCH_FIXTURE_OWNER only", async () => {
    const off = await setup({ fixtures: false });
    await off.db.insert(ws.newsItems).values(badNews("fixture"));
    expect((await watchTick(off.deps, NOW)).alerts.inserted).toBe(0);
    await db!.drop();
    db = null;

    const on = await setup({ fixtures: true, fixtureOwner: A });
    await on.db.insert(ws.newsItems).values(badNews("fixture"));
    await watchTick(on.deps, NOW);
    const rows = await alertsOf(on.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ownerAccountId: A, origin: "fixture" });
    expect(rows[0].text).toContain("(Built from recorded test data.)");
  });

  it("prunes at most once a minute: news after 7 days, bars after 92, spend after 90", async () => {
    const { db, deps } = await setup();
    const DAY = 24 * HOUR;
    const old = { ...badNews()[0]!, itemId: "old", storyId: "TSLA:old", pubAt: new Date(NOW.getTime() - 8 * DAY) };
    const kept = { ...badNews()[0]!, itemId: "kept", storyId: "TSLA:kept", pubAt: new Date(NOW.getTime() - 6 * DAY) };
    await db.insert(ws.newsItems).values([old, kept]);
    await db.insert(ws.realBars).values([
      { ticker: "TSLA", at: new Date(NOW.getTime() - 93 * DAY), close: 1, sessionDate: "2026-09-12", origin: "live" },
      { ticker: "TSLA", at: new Date(NOW.getTime() - 91 * DAY), close: 1, sessionDate: "2026-09-14", origin: "live" },
    ]);
    await db.insert(ws.llmSpend).values([
      { day: "2026-09-14", purpose: "watch_score", model: "claude-haiku-5-5", status: "ok", costUsd: 0.001 },
      { day: "2026-09-16", purpose: "watch_score", model: "claude-haiku-5-5", status: "ok", costUsd: 0.001 },
    ]);
    const r1 = await watchTick(deps, NOW);
    expect(r1.pruned).toMatchObject({ news: 1, bars: 1, spend: 1 });
    expect((await db.select().from(ws.newsItems)).some((n: any) => n.itemId === "old")).toBe(false);
    expect((await db.select().from(ws.newsItems)).some((n: any) => n.itemId === "kept")).toBe(true);
    const r2 = await watchTick(deps, later(30_000));
    expect(r2.pruned).toBeNull();
  });

  it("injectFixtures job 1: the TSLA bars up to the segment's moment and the 2 job 1 stories, all marked fixture", async () => {
    const { db } = await setup({ fixtures: true, fixtureOwner: A });
    const r = await injectFixtures(db, 1, NOW, FIXTURES);
    expect(r).toMatchObject({ ticker: "TSLA", news: 2, bars: 3498 });
    const bars = await db.select().from(ws.realBars);
    expect(bars.every((b: any) => b.origin === "fixture")).toBe(true);
    expect(bars.map((b: any) => b.at.toISOString()).sort().at(-1)).toBe("2026-11-20T15:00:00.000Z");
    const news = await db.select().from(ws.newsItems);
    expect(news.map((n: any) => n.publisher).sort()).toEqual(["Electrek", "SiliconANGLE"]);
    expect(news.every((n: any) => n.origin === "fixture" && n.pubAt.getTime() < NOW.getTime())).toBe(true);
  });

  const AAPL_TOKEN = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
  const JOB2_TEXT =
    "tAAPL is likely to rise (low confidence). 4 of 6 similar moments since 18 Sep rose more than 1% in 4 h; usually 15%. I'd buy 0.00013 ETH now. What about you? (Built from recorded test data.)";

  it("injectFixtures job 2: the AAPL bars up to 2026-12-03T17:25Z (segment-aapl-pass), no news, all marked fixture", async () => {
    const { db } = await setup({ fixtures: true, fixtureOwner: A });
    const r = await injectFixtures(db, 2, NOW, FIXTURES);
    expect(r).toMatchObject({ ticker: "AAPL", news: 0, bars: 4115 });
    const bars = await db.select().from(ws.realBars);
    expect(bars.every((b: any) => b.origin === "fixture" && b.ticker === "AAPL")).toBe(true);
    expect(bars.map((b: any) => b.at.toISOString()).sort().at(-1)).toBe("2026-12-03T17:25:00.000Z");
  });

  it("job 2 end to end in the worker: a pattern alert to WATCH_FIXTURE_OWNER only, rise, buy 0.00013 ETH, exact text", async () => {
    const { db, deps } = await setup({ fixtures: true, fixtureOwner: A });
    deps.stocks = [{ symbol: "tAAPL", tokenId: AAPL_TOKEN, ticker: "AAPL" }];
    await injectFixtures(db, 2, NOW, FIXTURES);
    const r = await watchTick(deps, NOW);
    const rows = await alertsOf(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ownerAccountId: A, tokenId: AAPL_TOKEN, direction: "rise", trigger: "pattern", confidence: "low", move: { side: "buy", eth: 0.00013 }, origin: "fixture", text: JOB2_TEXT });
    expect(rows[0].evidence).toMatchObject({ storyIds: [], newsUnread: null, pattern: { reason: "pass", similar: 6, rose: 4 } });
    expect(r.traces.find((t) => t.ownerAccountId === A)!.trace.pattern).toMatchObject({ passes: true, direction: "rise" });
  });

  it("scoring off (no LLM key): the scorer is not called, and an alert says news scoring is off, not the cost limit", async () => {
    let scoreCalls = 0;
    const { db, deps } = await setup({ fixtures: true, fixtureOwner: A, scoring: false });
    deps.stocks = [{ symbol: "tAAPL", tokenId: AAPL_TOKEN, ticker: "AAPL" }];
    deps.score = async () => {
      scoreCalls++;
      return { status: "nothing_to_score", stories: 0, scored: 0, costUsd: 0, newsUnread: null };
    };
    await injectFixtures(db, 2, NOW, FIXTURES);
    const r = await watchTick(deps, NOW);
    expect(scoreCalls).toBe(0);
    expect(r.score).toBeNull();
    const [row] = await alertsOf(db);
    expect(row.text).toContain("I didn't read the news this time: news scoring is off.");
    expect(row.text).not.toContain("cost limit");
    expect(row.evidence.newsUnread).toBe("off");
  });
});
