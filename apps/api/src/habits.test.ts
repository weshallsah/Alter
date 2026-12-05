import { habitSentenceVariants, type PricePoint, type Trade } from "@alter/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import type { HistoryResult } from "./deps.js";
import { clearHabitCache } from "./routes/habits.js";

const TOKEN = "0.0.1183558";

// The fixture's trades are all marked seeded, so these tests run in demo mode, where seeded
// trades are kept and labelled. Outside demo mode they are dropped (config.test.ts).
const demoBefore = process.env.ALTER_DEMO;
beforeAll(() => {
  process.env.ALTER_DEMO = "1";
});
afterAll(() => {
  if (demoBefore === undefined) delete process.env.ALTER_DEMO;
  else process.env.ALTER_DEMO = demoBefore;
});
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * `rounds` times: another trader drops the price 0.6%, the account buys 2 HBAR
 * ten seconds later, the price recovers. Rounds are three minutes apart.
 */
function dipHistory(rounds: number): HistoryResult {
  const prices: PricePoint[] = [{ at: iso(T0 - 600_000), price: 0.02 }];
  const trades: Trade[] = [];
  for (let i = 0; i < rounds; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t), price: 0.02 * 0.994 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 2, amountOut: 100, txId: `0.0.5@${1000 + i}.000000001` });
    prices.push({ at: iso(t + 10_000), price: 0.02 * 0.9941 });
    prices.push({ at: iso(t + 40_000), price: 0.02 });
  }
  return {
    source: "live",
    trades,
    pricesByToken: { [TOKEN]: prices },
    from: iso(T0 - 600_000),
    to: iso(T0 + rounds * 180_000),
    seededTxIds: trades.map((t) => t.txId),
  };
}

const appWith = (history: HistoryResult | Error, word?: () => Promise<string>) =>
  buildApp({
    checkDb: async () => true,
    tokenSymbol: async () => "SAUCE",
    history: async () => {
      if (history instanceof Error) throw history;
      return history;
    },
    word,
  });

afterEach(clearHabitCache);

describe("GET /habits", () => {
  it("finds one habit with its evidence, a draft card and a replay", async () => {
    const res = await appWith(dipHistory(8)).inject({ method: "GET", url: "/habits?account=0.0.5&network=mainnet" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.source).toBe("live");
    expect(body.isOwner).toBe(false);
    expect(body.habits).toHaveLength(1);
    const h = body.habits[0];
    expect(h.habit.count).toBe(8);
    expect(h.habit.medianSize).toBe(2);
    expect(h.evidence).toHaveLength(8);
    expect(h.evidence[0].url).toContain("hashscan.io/mainnet/transaction/");
    expect(h.seeded).toBe(true);
    expect(h.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(h.draft.conditions.priceChangePct).toBeLessThan(0);
    expect(h.replay.realTrades).toBe(8);
    expect(h.replay.coincided).toBeGreaterThanOrEqual(6);
    expect(h.wordedBy).toBe("code");
    expect(JSON.stringify(body)).not.toMatch(/profit|loss|pnl/i);
  });

  it("says 0 habits for a history below the minimum", async () => {
    const res = await appWith(dipHistory(4)).inject({ method: "GET", url: "/habits?account=0.0.5" });
    expect(res.statusCode).toBe(200);
    expect(res.json().habits).toEqual([]);
    expect(res.json().tradeCount).toBe(4);
  });

  it("keeps the LLM's pick when it is one of the code-built sentences, and drops any other text", async () => {
    const history = dipHistory(8);
    const picked = await appWith(history, async (habit, symbol) => habitSentenceVariants(habit, symbol)[2]!).inject({ method: "GET", url: "/habits?account=0.0.5" });
    const h = picked.json().habits[0];
    expect(h.wordedBy).toBe("llm");
    expect(h.sentence).toBe(habitSentenceVariants(h.habit, h.tokenSymbol)[2]);
    clearHabitCache();
    const reworded = await appWith(history, async (_h, _s, sentence) => sentence.replace(/^In /, "Across ")).inject({ method: "GET", url: "/habits?account=0.0.5" });
    expect(reworded.json().habits[0].wordedBy).toBe("code");
    expect(reworded.json().habits[0].sentence).toBe(habitSentenceVariants(h.habit, h.tokenSymbol)[0]);
  });

  it("drops an LLM wording that invents a number, and one that fails", async () => {
    const invented = await appWith(dipHistory(8), async () => "You bought it 99 times and made 12% each time.").inject({
      method: "GET",
      url: "/habits?account=0.0.5",
    });
    expect(invented.json().habits[0].wordedBy).toBe("code");
    clearHabitCache();
    const failed = await appWith(dipHistory(8), async () => {
      throw new Error("no key");
    }).inject({ method: "GET", url: "/habits?account=0.0.5" });
    expect(failed.json().habits[0].wordedBy).toBe("code");
  });

  it("answers 502 with the reason when the history cannot be read", async () => {
    const res = await appWith(new Error("mirror node HTTP 500")).inject({ method: "GET", url: "/habits?account=0.0.5" });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatch(/mirror node HTTP 500/);
  });

  it("rejects a bad account ID or network", async () => {
    const app = appWith(dipHistory(8));
    expect((await app.inject({ method: "GET", url: "/habits?account=abc" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/habits?account=0.0.5&network=previewnet" })).statusCode).toBe(400);
  });
});

describe("POST /habits/arm", () => {
  it("needs the owner account and a habit for that token", async () => {
    const before = process.env.OWNER_ACCOUNT_ID;
    process.env.OWNER_ACCOUNT_ID = "0.0.5";
    try {
      const app = appWith(dipHistory(8));
      const missing = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: "0.0.999", evidenceHash: "x" } });
      expect(missing.statusCode).toBe(404);
      // The habit exists, but this test app has no database to store the card in.
      const shown = (await app.inject({ method: "GET", url: "/habits?account=0.0.5" })).json().habits[0].evidenceHash as string;
      const noHash = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: TOKEN } });
      expect(noHash.statusCode).toBe(400);
      const stale = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: TOKEN, evidenceHash: "0".repeat(64) } });
      expect(stale.statusCode).toBe(409);
      const noDb = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: TOKEN, evidenceHash: shown } });
      expect(noDb.statusCode).toBe(503);
      const badEdit = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: TOKEN, evidenceHash: shown, edit: { priceChangePct: 0 } } });
      expect(badEdit.statusCode).toBe(400);
    } finally {
      if (before === undefined) delete process.env.OWNER_ACCOUNT_ID;
      else process.env.OWNER_ACCOUNT_ID = before;
    }
  });
});
