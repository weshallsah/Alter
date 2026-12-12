import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { backtest, decideAlert, floor8, matchPattern, recentAlertAt, wilsonLower, type DecideInput, type PatternResult, type ScoredItem } from "./watch.js";
import { clusterStories, parseGoogleNewsRss, parseYahooChart, type Bar, type NewsItem } from "./watch-sources.js";

// Acceptance tests, docs/watch/contract.md §12 (watch), green at stage 4.
// Owner decision A (2026-12-13, harness.md W4): the overnight jump counts. Shapes and the current move compare raw
// closes, also across the close. Every pattern number below is measured that way.

const F = (name: string) => readFileSync(fileURLToPath(new URL(`./__fixtures__/watch/${name}`, import.meta.url)), "utf8");
const RECORDED_AT = new Date("2026-12-12T18:27:13Z");
const LONG = 180_000;

/** "Job history": the ticker's 60d file parsed, cut at (and including) the segment's bars[96].at. */
function jobHistory(ticker: string, segment: string): Bar[] {
  const seg = JSON.parse(F(`bars/${segment}.json`)) as { bars: { at: string }[] };
  const moment = seg.bars[96]!.at;
  return parseYahooChart(F(`bars/${ticker}-5m-60d.json`), ticker).bars.filter((b) => b.at <= moment);
}

describe("wilsonLower", () => {
  it("6/6 → 0.6097, 5/6 → 0.4365, 10/10 → 0.7225, 0/0 → 0", () => {
    expect(wilsonLower(6, 6)).toBeCloseTo(0.6097, 4);
    expect(wilsonLower(5, 6)).toBeCloseTo(0.4365, 4);
    expect(wilsonLower(10, 10)).toBeCloseTo(0.7225, 4);
    expect(wilsonLower(0, 0)).toBe(0);
  });
});

describe("matchPattern", () => {
  it("too_few_bars at 144 bars", () => {
    const bars = jobHistory("TSLA", "segment-tsla-drop").slice(-144);
    const r = matchPattern(bars);
    expect(r.reason).toBe("too_few_bars");
    expect(r.passes).toBe(false);
    expect(r.direction).toBeNull();
  });

  it("no look-ahead: every match ends its future before the current window; changing a close after index N−49 changes no candidate outcome", () => {
    const bars = jobHistory("TSLA", "segment-tsla-drop");
    const N = bars.length;
    const sorted = [...bars].sort((a, b) => a.at.localeCompare(b.at));
    const before = matchPattern(bars);
    // Candidate j needs j + 48 ≤ N − 49, so its bar is at or before index N − 97.
    for (const m of before.matches) expect(m.at <= sorted[N - 97]!.at).toBe(true);
    const changed = sorted.map((b, i) => (i > N - 49 ? { ...b, close: b.close * (i === N - 1 ? 1.0001 : 0.9999) } : b));
    const after = matchPattern(changed);
    const outcome = new Map(before.matches.map((m) => [m.at, m.outcomePct]));
    let common = 0;
    for (const m of after.matches) {
      const was = outcome.get(m.at);
      if (was === undefined) continue;
      common++;
      expect(m.outcomePct).toBe(was);
    }
    expect(common).toBeGreaterThan(0);
  });

  it("accepts bars in any order", () => {
    const bars = jobHistory("TSLA", "segment-tsla-drop");
    const shuffled = [...bars].reverse();
    expect(matchPattern(shuffled)).toEqual(matchPattern(bars));
  });

  it("job 1 pattern (TSLA, N 3,498, raw closes): −2.2901%, 5 similar, 2 fell, 2 rose, 3,402 base windows → too_few_similar", () => {
    const bars = jobHistory("TSLA", "segment-tsla-drop");
    expect(bars).toHaveLength(3498);
    const r = matchPattern(bars);
    expect(r.currentMovePct).toBeCloseTo(-2.2901, 4);
    expect(r.similar).toBe(5);
    expect(r.fell).toBe(2);
    expect(r.rose).toBe(2);
    expect(r.baseWindows).toBe(3402);
    expect(r.reason).toBe("too_few_similar");
    expect(r.passes).toBe(false);
    expect(r.horizon).toBe("4h");
    expect(r.since).toBe("2026-09-18");
    expect(r.maxDistance).toBeCloseTo(Math.max(0.5, 0.25 * 2.2901), 3);
    expect(r.matches).toHaveLength(5);
    expect(r.matches.filter((m) => m.outcomePct < -1)).toHaveLength(2);
    expect(r.matches.filter((m) => m.outcomePct > 1)).toHaveLength(2);
    for (const m of r.matches) expect(m.distance).toBeLessThanOrEqual(r.maxDistance);
  });

  it("job 2 pattern (AAPL, segment-aapl-pass, N 4,115, raw closes): −1.7670%, 6 similar, 4 rose, 0 fell → pass, rise, low", () => {
    const bars = jobHistory("AAPL", "segment-aapl-pass");
    expect(bars).toHaveLength(4115);
    expect(bars.at(-1)!.at).toBe("2026-12-03T17:25:00.000Z");
    const r = matchPattern(bars);
    expect(r.currentMovePct).toBeCloseTo(-1.767, 4);
    expect(r.maxDistance).toBeCloseTo(0.5, 6);
    expect(r.similar).toBe(6);
    expect(r.rose).toBe(4);
    expect(r.fell).toBe(0);
    expect(r.baseRose).toBeCloseTo(0.1461, 4);
    expect(r.lowerBound).toBeCloseTo(0.3, 4);
    expect(r).toMatchObject({ passes: true, reason: "pass", direction: "rise", confidence: "low", since: "2026-09-18", horizon: "4h" });
    expect(r.matches).toHaveLength(6);
  });

  it("AAPL dip-rebound (not a sample job; N 3,742, raw closes): −2.1039%, 18 similar, 3 fell, 1 rose → no_edge", () => {
    const bars = jobHistory("AAPL", "segment-aapl-dip-rebound");
    expect(bars).toHaveLength(3742);
    const r = matchPattern(bars);
    expect(r.currentMovePct).toBeCloseTo(-2.1039, 4);
    expect(r.similar).toBe(18);
    expect(r.fell).toBe(3);
    expect(r.rose).toBe(1);
    expect(r.reason).toBe("no_edge");
    expect(r.passes).toBe(false);
  });

  it("job 3 pattern (AAPL quiet, N 4,023, raw closes): +0.2425% → flat", () => {
    const bars = jobHistory("AAPL", "segment-quiet");
    expect(bars).toHaveLength(4023);
    const r = matchPattern(bars);
    expect(r.currentMovePct).toBeCloseTo(0.2425, 4);
    expect(r.reason).toBe("flat");
    expect(r.passes).toBe(false);
    expect(r.similar).toBe(0);
  });

  it(
    "random walk is rarely a pattern: mulberry32 seed 1, 60 × 78 bars, σ 0.4% → passes in < 1% of 3,181 prefixes",
    () => {
      const bars = randomWalk();
      expect(bars).toHaveLength(4680);
      let evaluations = 0;
      let passes = 0;
      for (let n = 1500; n <= bars.length; n++) {
        evaluations++;
        if (matchPattern(bars.slice(0, n)).passes) passes++;
      }
      expect(evaluations).toBe(3181);
      expect(passes / evaluations).toBeLessThan(0.01);
    },
    LONG,
  );
});

describe("backtest", () => {
  // Contract §2.5 "Backtest": 3,126 evaluations each; raw closes across the overnight jump (owner decision A).
  for (const t of ["TSLA", "NVDA"] as const) {
    it(
      `${t}: 3,126 evaluations, 0 passes, 0 alerts, hitRate and baseRate null`,
      () => {
        const r = backtest(parseYahooChart(F(`bars/${t}-5m-60d.json`), t).bars);
        expect(r).toMatchObject({ ticker: t, evaluations: 3126, passes: 0, alerts: 0, alertDays: 0, maxAlertsPerDay: 0, judged: 0, hits: 0, hitRate: null, baseRate: null });
        expect(r.list).toEqual([]);
      },
      LONG,
    );
  }
  it(
    "AAPL: 5 passes become 1 alert after the 1 h limit, on 1 day; not a hit (+0.93% < 1%); base rate 0.1461",
    () => {
      const r = backtest(parseYahooChart(F("bars/AAPL-5m-60d.json"), "AAPL").bars);
      expect(r).toMatchObject({ ticker: "AAPL", evaluations: 3126, passes: 5, alerts: 1, alertDays: 1, maxAlertsPerDay: 1, judged: 1, hits: 0, hitRate: 0 });
      expect(r.baseRate).toBeCloseTo(0.1461, 4);
      expect(r.list).toHaveLength(1);
      expect(r.list[0]).toMatchObject({ at: "2026-12-03T17:25:00.000Z", session: "2026-12-03", direction: "rise", hit: false });
      expect(r.list[0]!.outcomePct).toBeCloseTo(0.9269, 4);
      expect(r.list[0]!.base).toBeCloseTo(0.1461, 4);
    },
    LONG,
  );
  it(
    "the rarity gate: at most 1 alert per day per stock on all 3 stocks",
    () => {
      for (const t of ["TSLA", "AAPL", "NVDA"] as const) {
        const r = backtest(parseYahooChart(F(`bars/${t}-5m-60d.json`), t).bars);
        expect(r.maxAlertsPerDay, t).toBeLessThanOrEqual(1);
        expect(r.alerts, t).toBeLessThanOrEqual(r.passes);
      }
    },
    LONG * 3,
  );
  it("evaluations = N − fromBars + 1, and the rate limit counts alerts, not passes", () => {
    const bars = randomWalk().slice(0, 1600);
    const r = backtest(bars, { fromBars: 1500 });
    expect(r.evaluations).toBe(101);
    expect(r.alerts).toBeLessThanOrEqual(r.passes);
    expect(r.judged).toBeLessThanOrEqual(r.alerts);
  });
});

describe("recentAlertAt and floor8", () => {
  const created = "2026-12-14T14:50:00.000Z";
  const decided = "2026-12-14T15:50:00.000Z";
  it("answered alerts run from decidedAt; pending and expired ones from createdAt", () => {
    expect(recentAlertAt({ status: "ignored", createdAt: created, decidedAt: decided })).toBe(decided);
    expect(recentAlertAt({ status: "acted", createdAt: created, decidedAt: decided })).toBe(decided);
    expect(recentAlertAt({ status: "failed", createdAt: created, decidedAt: decided })).toBe(decided);
    expect(recentAlertAt({ status: "ignored", createdAt: created, decidedAt: null })).toBe(created);
    expect(recentAlertAt({ status: "pending", createdAt: created, decidedAt: null })).toBe(created);
    expect(recentAlertAt({ status: "expired", createdAt: created, decidedAt: decided })).toBe(created);
  });
  it("floor8 rounds down to 8 decimal places", () => {
    expect(floor8(0.000130009)).toBe(0.00013);
    expect(floor8(0.123456789)).toBe(0.12345678);
    expect(floor8(0.1 + 0.2)).toBe(0.3);
    expect(floor8(0)).toBe(0);
  });
});

// ---- decideAlert ----

const TSLA_TOKEN = "0xcac85009c63e8685256cb729fffbba85830047ef";
const AAPL_TOKEN = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const HOUR = 3_600_000;
const MIN = 60_000;
/** Monday 2026-12-14 11:00 New York: the market is open, well past the first 30 minutes. */
const OPEN_NOW = "2026-12-14T16:00:00.000Z";
const at = (iso: string, deltaMs: number) => new Date(Date.parse(iso) + deltaMs).toISOString();

const GOOGLE = () => parseGoogleNewsRss(F("news/google-tsla.xml"), "TSLA", RECORDED_AT);

/** Scores items with their cluster's storyId, and moves pubAt to the times given (recorded pubDates are days old). */
function scored(items: NewsItem[], label: ScoredItem["label"], strength: number, pubAts: string[]): ScoredItem[] {
  const { assignments } = clusterStories(items, []);
  const story = new Map(assignments.map((a) => [a.itemId, a.storyId]));
  return items.map((it, k) => ({ ...it, pubAt: pubAts[k] ?? pubAts[0]!, storyId: story.get(it.itemId)!, label, strength, reason: "test" }));
}

const FLAT: PatternResult = {
  passes: false, direction: null, reason: "flat", currentMovePct: 0.2, maxDistance: 0.5,
  similar: 0, fell: 0, rose: 0, baseFell: 0.2, baseRose: 0.25, baseWindows: 3402,
  lowerBound: null, confidence: null, horizon: "4h", since: "2026-09-18", matches: [],
};
/** 7 of 8 fell, base 20%: wilsonLower(7, 8) = 0.5291 → passes (edge 0.33), confidence low. */
const PASS_FALL: PatternResult = {
  ...FLAT, passes: true, direction: "fall", reason: "pass", currentMovePct: -2.5, maxDistance: 0.625,
  similar: 8, fell: 7, rose: 0, lowerBound: 0.5291, confidence: "low",
};
/** 10 of 10 rose, base 25%: wilsonLower(10, 10) = 0.7225 → passes, confidence high. */
const PASS_RISE: PatternResult = {
  ...FLAT, passes: true, direction: "rise", reason: "pass", currentMovePct: -2.1, maxDistance: 0.525,
  similar: 10, fell: 0, rose: 10, lowerBound: 0.7225, confidence: "high",
};

const base = (o: Partial<DecideInput> = {}): DecideInput => ({
  now: OPEN_NOW,
  symbol: "tTSLA",
  tokenId: TSLA_TOKEN,
  items: [],
  pattern: FLAT,
  newsUnread: null,
  fromFixtures: false,
  recentAlerts: [],
  holdingUnits: 10n ** 18n,
  charter: { maxTradeAmount: 0.01, dailyCapAmount: 0.1, maxSlippageBps: 100, bannedTokens: [] },
  spentTodayEth: 0,
  poolEth: 0.0207,
  buyCardSizesEth: [],
  ...o,
});

/** decideAlert, plus the rule every text obeys: the word "will" never appears. */
function decide(i: DecideInput) {
  const out = decideAlert(i);
  if (out.alert) expect(out.alert.text).not.toMatch(/\bwill\b/i);
  return out;
}

/** Job 1 news: google items 7 (Electrek) and 9 (SiliconANGLE), bad, strength 3, published 30 and 20 minutes before `now`. */
const job1Items = (now: string) => {
  const g = GOOGLE();
  return scored([g[7]!, g[9]!], "bad", 3, [at(now, -30 * MIN), at(now, -20 * MIN)]);
};

describe("decideAlert", () => {
  it("job 1: two bad stories from 2 publishers, pattern too_few_similar → fall, news, low, sell 25%, exact text", () => {
    const pattern = matchPattern(jobHistory("TSLA", "segment-tsla-drop"));
    const { alert, trace } = decide(base({ items: job1Items(OPEN_NOW), pattern, fromFixtures: true }));
    expect(alert).not.toBeNull();
    expect(alert!.direction).toBe("fall");
    expect(alert!.trigger).toBe("news");
    expect(alert!.confidence).toBe("low");
    expect(alert!.move).toEqual({ side: "sell", pct: 25 });
    expect(alert!.text).toBe(
      "tTSLA is likely to fall (low confidence). 2 sources report bad news in the last 2 h. I'd sell 25% now. What about you? (Built from recorded test data.)",
    );
    expect(alert!.headlines).toHaveLength(2);
    expect(alert!.headlines.map((h) => h.publisher).sort()).toEqual(["Electrek", "SiliconANGLE"]);
    expect(alert!.storyIds).toHaveLength(2);
    expect(alert!.expiresAt).toBe(at(OPEN_NOW, HOUR));
    expect(trace.suppressedBy).toBeNull();
    expect(trace.marketOpen).toBe(true);
    expect(trace.bad.sources).toBe(2);
    expect(trace.bad.maxStrength).toBe(3);
    expect(trace.newsDirection).toBe("fall");
    expect(trace.pattern.reason).toBe("too_few_similar");
    expect(trace.pattern.similar).toBe(5);
    expect(trace.pattern.fell).toBe(2);
  });

  it("syndicated only: google items 0 + 10 (one story, 2 publishers) → nothing_passed (1 source)", () => {
    const g = GOOGLE();
    const items = scored([g[0]!, g[10]!], "bad", 3, [at(OPEN_NOW, -20 * MIN)]);
    expect(items[0]!.storyId).toBe(items[1]!.storyId);
    const { alert, trace } = decide(base({ items }));
    expect(alert).toBeNull();
    expect(trace.suppressedBy).toBe("nothing_passed");
    expect(trace.bad.sources).toBe(1);
  });

  it("job 3 quiet: routine headlines neutral/0 and the quiet AAPL bars → no alert, nothing_passed, pattern flat", () => {
    const g = GOOGLE();
    const items = scored([g[12]!, g[26]!, g[78]!], "neutral", 0, [at(OPEN_NOW, -40 * MIN), at(OPEN_NOW, -25 * MIN), at(OPEN_NOW, -10 * MIN)]);
    const pattern = matchPattern(jobHistory("AAPL", "segment-quiet"));
    const { alert, trace } = decide(base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, items, pattern, fromFixtures: true }));
    expect(alert).toBeNull();
    expect(trace.suppressedBy).toBe("nothing_passed");
    expect(trace.pattern.reason).toBe("flat");
    expect(trace.bad.sources).toBe(0);
    expect(trace.good.sources).toBe(0);
  });

  describe("quiet hours", () => {
    it("job 1 input on Saturday 2026-12-12 → market_closed", () => {
      const now = "2026-12-12T16:00:00.000Z";
      const { alert, trace } = decide(base({ now, items: job1Items(now) }));
      expect(alert).toBeNull();
      expect(trace.marketOpen).toBe(false);
      expect(trace.suppressedBy).toBe("market_closed");
    });
    it("same stories, Monday 09:45 New York, published after Friday's close → alert (grace window)", () => {
      const now = "2026-12-14T14:45:00.000Z";
      const g = GOOGLE();
      const items = scored([g[7]!, g[9]!], "bad", 3, ["2026-12-12T15:40:00.000Z", "2026-12-13T20:00:00.000Z"]);
      const { alert, trace } = decide(base({ now, items }));
      expect(trace.graceWindow).toBe(true);
      expect(alert).not.toBeNull();
      expect(alert!.trigger).toBe("news");
      expect(alert!.direction).toBe("fall");
    });
    it("the same weekend stories at 10:15 New York (past the 30-minute grace) → no alert", () => {
      const now = "2026-12-14T15:15:00.000Z";
      const g = GOOGLE();
      const items = scored([g[7]!, g[9]!], "bad", 3, ["2026-12-12T15:40:00.000Z", "2026-12-13T20:00:00.000Z"]);
      const { alert, trace } = decide(base({ now, items }));
      expect(trace.graceWindow).toBe(false);
      expect(alert).toBeNull();
      expect(trace.suppressedBy).toBe("nothing_passed");
    });
  });

  it("recency on first fetch: stories published 3 h before now (fetched now) → no alert", () => {
    const g = GOOGLE();
    const items = scored([g[7]!, g[9]!], "bad", 3, [at(OPEN_NOW, -3 * HOUR)]);
    const { alert, trace } = decide(base({ items }));
    expect(alert).toBeNull();
    expect(trace.recentItems).toBe(0);
    expect(trace.suppressedBy).toBe("nothing_passed");
  });

  describe("rate limit", () => {
    it("an ignored alert 30 min ago → rate_limit", () => {
      const { alert, trace } = decide(base({ items: job1Items(OPEN_NOW), recentAlerts: [{ at: at(OPEN_NOW, -30 * MIN), status: "ignored", storyIds: [] }] }));
      expect(alert).toBeNull();
      expect(trace.suppressedBy).toBe("rate_limit");
    });
    it("made 70 min ago and ignored 10 min ago → rate_limit (the hour runs from the answer)", () => {
      const row = { status: "ignored" as const, createdAt: at(OPEN_NOW, -70 * MIN), decidedAt: at(OPEN_NOW, -10 * MIN) };
      const { alert, trace } = decide(base({ items: job1Items(OPEN_NOW), recentAlerts: [{ at: recentAlertAt(row), status: row.status, storyIds: [] }] }));
      expect(alert).toBeNull();
      expect(trace.suppressedBy).toBe("rate_limit");
    });
    it("a failed alert 30 min ago → alert allowed", () => {
      const { alert } = decide(base({ items: job1Items(OPEN_NOW), recentAlerts: [{ at: at(OPEN_NOW, -30 * MIN), status: "failed", storyIds: [] }] }));
      expect(alert).not.toBeNull();
    });
    it("a failed alert frees its stories too: the same job 1 news, failed 10 min ago → the alert is made again", () => {
      const items = job1Items(OPEN_NOW);
      const storyIds = items.map((i) => i.storyId);
      const { alert, trace } = decide(base({ items, recentAlerts: [{ at: at(OPEN_NOW, -10 * MIN), status: "failed", storyIds }] }));
      expect(trace.suppressedBy).toBeNull();
      expect(alert).toMatchObject({ direction: "fall", trigger: "news" });
      expect([...alert!.storyIds].sort()).toEqual([...new Set(storyIds)].sort());
    });
    it("stories already in an earlier alert do not count again", () => {
      const items = job1Items(OPEN_NOW);
      const { alert, trace } = decide(
        base({ items, recentAlerts: [{ at: at(OPEN_NOW, -90 * MIN), status: "acted", storyIds: items.map((i) => i.storyId) }] }),
      );
      expect(alert).toBeNull();
      expect(trace.suppressedBy).toBe("nothing_passed");
    });
  });

  it("conflict: a bad story and a good story, each strength ≥ 2 → conflict", () => {
    const g = GOOGLE();
    const bad = scored([g[7]!], "bad", 3, [at(OPEN_NOW, -20 * MIN)]);
    const good = scored([g[12]!], "good", 2, [at(OPEN_NOW, -10 * MIN)]);
    const { alert, trace } = decide(base({ items: [...bad, ...good] }));
    expect(alert).toBeNull();
    expect(trace.suppressedBy).toBe("conflict");
    expect(trace.newsDirection).toBe("conflict");
  });

  it("conflict: pattern passes one way, news points the other → conflict", () => {
    const g = GOOGLE();
    const good = scored([g[12]!], "good", 2, [at(OPEN_NOW, -10 * MIN)]);
    const { alert, trace } = decide(base({ items: good, pattern: PASS_FALL }));
    expect(alert).toBeNull();
    expect(trace.suppressedBy).toBe("conflict");
  });

  it("pattern alone, news unread → the cost-limit sentence, exact text", () => {
    const { alert } = decide(base({ pattern: PASS_FALL, newsUnread: "limit" }));
    expect(alert).not.toBeNull();
    expect(alert!.trigger).toBe("pattern");
    expect(alert!.confidence).toBe("low");
    expect(alert!.text).toBe(
      "tTSLA is likely to fall (low confidence). 7 of 8 similar moments since 18 Sep fell more than 1% in 4 h; usually 20%. I didn't read the news this time: the daily cost limit was reached. I'd sell 25% now. What about you?",
    );
  });

  it("news unread for each cause has its own honest sentence: limit, error, off", () => {
    const text = (newsUnread: DecideInput["newsUnread"]) => decide(base({ pattern: PASS_FALL, newsUnread })).alert!.text;
    expect(text("limit")).toContain("I didn't read the news this time: the daily cost limit was reached.");
    expect(text("error")).toContain("I didn't read the news this time: news scoring failed.");
    expect(text("off")).toContain("I didn't read the news this time: news scoring is off.");
    expect(text(null)).not.toContain("I didn't read the news");
    expect(text("error")).not.toContain("cost limit");
    expect(text("off")).not.toContain("cost limit");
  });

  describe("job 2: a real AAPL pattern alert, then 'no, wait'", () => {
    const job2 = (o: Partial<DecideInput> = {}) =>
      base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, pattern: matchPattern(jobHistory("AAPL", "segment-aapl-pass")), fromFixtures: true, ...o });
    it("no news, the pattern passes as a rise → trigger pattern, low confidence, a buy capped by the pool, exact text", () => {
      const { alert, trace } = decide(job2());
      expect(alert).not.toBeNull();
      expect(alert!).toMatchObject({ direction: "rise", trigger: "pattern", confidence: "low", move: { side: "buy", eth: 0.00013 }, storyIds: [], headlines: [] });
      expect(alert!.text).toBe(
        "tAAPL is likely to rise (low confidence). 4 of 6 similar moments since 18 Sep rose more than 1% in 4 h; usually 15%. I'd buy 0.00013 ETH now. What about you? (Built from recorded test data.)",
      );
      expect(trace.suppressedBy).toBeNull();
      expect(trace.pattern).toMatchObject({ passes: true, reason: "pass", direction: "rise", similar: 6, rose: 4, fell: 0 });
    });
    it("after 'no, wait' (ignored 5 min after the alert), Watch stays quiet about AAPL for an hour from the answer", () => {
      const row = { status: "ignored" as const, createdAt: OPEN_NOW, decidedAt: at(OPEN_NOW, 5 * MIN) };
      const recentAlerts = [{ at: recentAlertAt(row), status: row.status, storyIds: [] }];
      // 64 min after the alert, 59 after the answer: still quiet.
      expect(decide(job2({ now: at(OPEN_NOW, 64 * MIN), recentAlerts })).trace.suppressedBy).toBe("rate_limit");
      // 66 min after the alert, 61 after the answer: Watch may speak again.
      expect(decide(job2({ now: at(OPEN_NOW, 66 * MIN), recentAlerts })).alert).not.toBeNull();
    });
  });

  it("pattern and 1 bad source the same way → both, the pattern's confidence, exact text", () => {
    const g = GOOGLE();
    const bad = scored([g[7]!], "bad", 2, [at(OPEN_NOW, -20 * MIN)]);
    const { alert } = decide(base({ items: bad, pattern: PASS_FALL }));
    expect(alert).not.toBeNull();
    expect(alert!.trigger).toBe("both");
    expect(alert!.confidence).toBe("low");
    expect(alert!.text).toBe(
      "tTSLA is likely to fall (low confidence). 7 of 8 similar moments since 18 Sep fell more than 1% in 4 h; usually 20%. 1 source reports bad news in the last 2 h. I'd sell 25% now. What about you?",
    );
  });

  it("newsUnread never lowers a bar: 1 bad source + news unread, pattern not passing → no alert", () => {
    const g = GOOGLE();
    const bad = scored([g[7]!], "bad", 3, [at(OPEN_NOW, -20 * MIN)]);
    const { alert } = decide(base({ items: bad, newsUnread: "limit" }));
    expect(alert).toBeNull();
  });

  it("banned token → move null, 'I wouldn't trade on this.'", () => {
    const { alert } = decide(base({ items: job1Items(OPEN_NOW), charter: { ...base().charter, bannedTokens: [TSLA_TOKEN] } }));
    expect(alert).not.toBeNull();
    expect(alert!.move).toBeNull();
    expect(alert!.text).toContain("I wouldn't trade on this.");
    expect(alert!.text).not.toContain("I'd sell");
  });

  it("not holding → move null, moveWhy 'not holding', 'I wouldn't trade on this.'", () => {
    const { alert, trace } = decide(base({ items: job1Items(OPEN_NOW), holdingUnits: 0n }));
    expect(alert).not.toBeNull();
    expect(alert!.move).toBeNull();
    expect(trace.moveWhy).toBe("not holding");
    expect(alert!.text).toContain("I wouldn't trade on this.");
  });

  it("rise move capped by maxBuyEth for the pool (0.0207 ETH at 1% → 0.00013 ETH)", () => {
    const { alert } = decide(base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, pattern: PASS_RISE }));
    expect(alert).not.toBeNull();
    expect(alert!.direction).toBe("rise");
    expect(alert!.trigger).toBe("pattern");
    expect(alert!.confidence).toBe("high");
    expect(alert!.move).toEqual({ side: "buy", eth: 0.00013 });
    expect(alert!.text).toContain("tAAPL is likely to rise (high confidence).");
    expect(alert!.text).toContain("10 of 10 similar moments since 18 Sep rose more than 1% in 4 h; usually 25%.");
    expect(alert!.text).toContain("I'd buy 0.00013 ETH now.");
  });

  it("rise move uses the median of the owner's buy card sizes when the pool allows it", () => {
    const { alert } = decide(base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, pattern: PASS_RISE, poolEth: 1, buyCardSizesEth: [0.00006, 0.0001, 0.0002] }));
    expect(alert!.move).toEqual({ side: "buy", eth: 0.0001 });
  });

  it("rise move below CARD_MIN_SIZE_ETH → null, and moveWhy names the limit", () => {
    const { alert, trace } = decide(base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, pattern: PASS_RISE, poolEth: 0.001 }));
    expect(alert).not.toBeNull();
    expect(alert!.move).toBeNull();
    expect(trace.moveWhy.length).toBeGreaterThan(0);
    expect(alert!.text).toContain("I wouldn't trade on this.");
  });

  it("rise move limited by what is left of today's cap", () => {
    const { alert } = decide(base({ symbol: "tAAPL", tokenId: AAPL_TOKEN, pattern: PASS_RISE, poolEth: 1, spentTodayEth: 0.0999 }));
    expect(alert!.move).toEqual({ side: "buy", eth: 0.0001 });
  });
});

// ---- random walk ----

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 60 weekday sessions × 78 five-minute bars from 2026-09-21, Gaussian steps (Box–Muller), σ 0.4% per bar. */
function randomWalk(): Bar[] {
  const rnd = mulberry32(1);
  const gauss = () => {
    const u = Math.max(rnd(), 1e-12);
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const bars: Bar[] = [];
  let close = 100;
  const day = new Date("2026-09-21T00:00:00Z");
  let sessions = 0;
  while (sessions < 60) {
    const wd = day.getUTCDay();
    if (wd !== 0 && wd !== 6) {
      const session = day.toISOString().slice(0, 10);
      const open = Date.parse(`${session}T13:30:00Z`);
      for (let k = 0; k < 78; k++) {
        close *= 1 + 0.004 * gauss();
        bars.push({ ticker: "RAND", at: new Date(open + k * 5 * MIN).toISOString(), close, session });
      }
      sessions++;
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return bars;
}
