import { fileURLToPath } from "node:url";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { afterEach, describe, expect, it } from "vitest";
import type { WatchConfig } from "./config.js";
import { HostBudget, type FetchLike } from "./watch-fetch.js";
import { injectFixtures } from "./watch-inject.js";
import { watchTick, type WatchDeps } from "./watch.js";

// Acceptance tests, docs/watch/contract.md §12 (worker watch, sample job 3), green at stage 6.
// Job 3: quiet AAPL bars (segment-quiet, cut at 2026-12-02T16:15Z) and 3 routine headlines. The headlines are
// TSLA ones from google-tsla.xml, stored under AAPL on purpose (contract §5 Fixtures): the case is "routine news
// does not move Watch", and none of them can be bad or good news for AAPL.

const FIXTURES = fileURLToPath(new URL("../../../packages/core/src/__fixtures__/watch/", import.meta.url));
/** Monday 2026-12-14 11:00 New York: the market is open. */
const NOW = new Date("2026-12-14T16:00:00.000Z");
const AAPL_TOKEN = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const A = "0x00000000000000000000000000000000000000d1";
const ws = schema as unknown as Record<string, any>;

/** Every live source is down (404), so the tick sees only the injected fixture rows. */
function offlineBudget() {
  const clock = { t: NOW.getTime() };
  const fetch: FetchLike = async () => ({ status: 404, headers: { get: () => "text/plain" }, text: async () => "" });
  return new HostBudget({ fetch, now: () => clock.t, sleep: async (ms) => void (clock.t += ms), timeoutMs: 50 });
}

describe("sample job 3 (database)", () => {
  let db: TestDatabase | null = null;
  afterEach(async () => {
    await db?.drop();
    db = null;
  });

  async function setup() {
    for (const t of ["newsItems", "realBars", "watchAlerts", "watchSources", "llmSpend"]) {
      if (!ws[t]) throw new Error(`not implemented: schema.${t} (contract §3, stage 6)`);
    }
    db = await createTestDatabase();
    const config: WatchConfig = { intervalMs: 300_000, model: "claude-haiku-5-5", dailyUsd: 0.5, scoring: true, fixtures: true, fixtureOwner: A, demoTokensFile: "unused" };
    const deps: WatchDeps = {
      db: db.db,
      config,
      budget: offlineBudget(),
      stocks: [{ symbol: "tAAPL", tokenId: AAPL_TOKEN, ticker: "AAPL" }],
      score: async () => ({ status: "nothing_to_score", stories: 0, scored: 0, costUsd: 0, newsUnread: null }),
      owners: async () => [
        { ownerAccountId: A, holdingUnits: 10n ** 18n, charter: { maxTradeAmount: 0.01, dailyCapAmount: 0.1, maxSlippageBps: 100, bannedTokens: [] }, spentTodayEth: 0, buyCardSizesEth: [] },
      ],
      poolEth: async () => 0.0207,
      log: () => {},
    };
    return { db: db.db, deps };
  }

  it("injectFixtures job 3: 4,023 AAPL bars up to 2026-12-02T16:15Z and the 3 routine headlines under AAPL, all fixture", async () => {
    const { db } = await setup();
    const r = await injectFixtures(db, 3, NOW, FIXTURES);
    expect(r).toEqual({ ticker: "AAPL", bars: 4023, news: 3 });
    const bars = await db.select().from(ws.realBars);
    expect(bars).toHaveLength(4023);
    expect(bars.every((b: any) => b.origin === "fixture" && b.ticker === "AAPL")).toBe(true);
    expect(bars.map((b: any) => b.at.toISOString()).sort().at(-1)).toBe("2026-12-02T16:15:00.000Z");
    const news = await db.select().from(ws.newsItems);
    expect(news.map((n: any) => n.publisher).sort()).toEqual(["Stock Traders Daily", "The Motley Fool", "Yahoo! Finance Canada"]);
    expect(news.every((n: any) => n.origin === "fixture" && n.ticker === "AAPL" && n.pubAt.getTime() < NOW.getTime())).toBe(true);
  });

  it("then watchTick: 0 alerts; the trace says nothing_passed with the pattern flat (+0.2425%), also once the headlines are scored neutral", async () => {
    const { db, deps } = await setup();
    await injectFixtures(db, 3, NOW, FIXTURES);
    const unscored = await watchTick(deps, NOW);
    // As the scorer would label them: routine, strength 0.
    await db.update(ws.newsItems).set({ label: "neutral", strength: 0, reason: "Routine.", scoredAt: NOW });
    const scored = await watchTick(deps, new Date(NOW.getTime() + 5 * 60_000));
    for (const r of [unscored, scored]) {
      expect(r.alerts).toEqual({ inserted: 0, skipped: 0 });
      const t = r.traces.find((x) => x.ownerAccountId === A && x.tokenId === AAPL_TOKEN);
      expect(t).toBeDefined();
      expect(t!.alert).toBe(false);
      expect(t!.trace.suppressedBy).toBe("nothing_passed");
      expect(t!.trace.recentItems).toBe(0);
      expect(t!.trace.pattern).toMatchObject({ passes: false, reason: "flat" });
      expect(t!.trace.pattern.currentMovePct).toBeCloseTo(0.2425, 4);
    }
    expect(await db.select().from(ws.watchAlerts)).toHaveLength(0);
  });
});
