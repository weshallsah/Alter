import { habitSentenceVariants, type PricePoint, type Trade } from "@alter/core";
import { afterEach, describe, expect, it } from "vitest";
import type { AppDeps, HistoryResult } from "./deps.js";
import { clearHabitCache } from "./routes/habits.js";
import { giveVault, harness, signIn, testAccount, tokenAddr, txHash, type Harness } from "./test/helpers.js";

const TOKEN = tokenAddr(0xa1001);
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const P0 = 0.00002;

/**
 * `rounds` times: another trader drops the price 0.6%, the vault buys 0.002 ETH
 * ten seconds later, the price recovers. Rounds are three minutes apart.
 */
function dipHistory(rounds: number): HistoryResult {
  const prices: PricePoint[] = [{ at: iso(T0 - 600_000), price: P0 }];
  const trades: Trade[] = [];
  for (let i = 0; i < rounds; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t), price: P0 * 0.994 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "ETH", tokenOut: TOKEN, amountIn: 0.002, amountOut: 100, txId: txHash(1000 + i) });
    prices.push({ at: iso(t + 10_000), price: P0 * 0.9941 });
    prices.push({ at: iso(t + 40_000), price: P0 });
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

const me = testAccount("habits-me");

const open: Harness[] = [];
afterEach(async () => {
  clearHabitCache();
  await Promise.all(open.splice(0).map((h) => h.close()));
});

/** A harness whose account has a vault (history is the vault's own); `get` is signed in, `anon` is not. */
async function setup(history: HistoryResult | Error, word?: AppDeps["word"], extra: Partial<AppDeps> = {}) {
  const h = await harness([me], {
    history: async () => {
      if (history instanceof Error) throw history;
      return history;
    },
    word,
    ...extra,
  });
  open.push(h);
  await giveVault(h, me);
  const cookie = await signIn(h.app, me);
  return {
    h,
    get: (url: string) => h.app.inject({ method: "GET", url, headers: { cookie } }),
    anon: (url: string) => h.app.inject({ method: "GET", url }),
  };
}

/** The dip habit twice, on two tokens. */
function twoTokenHistory(): HistoryResult {
  const a = dipHistory(8);
  const OTHER = tokenAddr(0xa1002);
  const shift = (txId: string) => `0x9${txId.slice(3)}`;
  const b = dipHistory(8);
  return {
    ...a,
    trades: [...a.trades, ...b.trades.map((t) => ({ ...t, tokenOut: OTHER, txId: shift(t.txId) }))],
    pricesByToken: { ...a.pricesByToken, [OTHER]: b.pricesByToken[TOKEN]! },
    seededTxIds: [...a.seededTxIds!, ...b.seededTxIds!.map(shift)],
  };
}

describe("GET /habits", () => {
  it("finds one habit with its evidence, a draft card and a replay", async () => {
    const s = await setup(dipHistory(8));
    const res = await s.anon(`/habits?account=${me.accountId}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.source).toBe("live");
    expect(body.isOwner).toBe(false);
    expect(body.habits).toHaveLength(1);
    const h = body.habits[0];
    expect(h.habit.count).toBe(8);
    expect(h.habit.medianSize).toBe(0.002);
    expect(h.evidence).toHaveLength(8);
    expect(h.evidence[0].url).toContain("/tx/0x");
    expect(h.seeded).toBe(true);
    expect(h.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(h.draft.conditions.priceChangePct).toBeLessThan(0);
    expect(h.replay.realTrades).toBe(8);
    // Buys come every 3 minutes and a draft waits at least 5, so it fires on every other buy.
    expect(h.draft.conditions.minMinutesSinceLastTrade).toBe(5);
    expect(h.replay.coincided).toBe(4);
    expect(h.wordedBy).toBe("code");
    expect(JSON.stringify(body)).not.toMatch(/profit|loss|pnl/i);
  });

  it("says 0 habits for a history below the minimum", async () => {
    const res = await (await setup(dipHistory(4))).anon(`/habits?account=${me.accountId}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().habits).toEqual([]);
    expect(res.json().tradeCount).toBe(4);
  });

  it("keeps the LLM's pick when it is one of the code-built sentences, and drops any other text", async () => {
    const history = dipHistory(8);
    const picked = await setup(history, async (habit, symbol) => habitSentenceVariants(habit, symbol)[2]!);
    const h = (await picked.get(`/habits?account=${me.accountId}`)).json().habits[0];
    expect(h.wordedBy).toBe("llm");
    expect(h.sentence).toBe(habitSentenceVariants(h.habit, h.tokenSymbol)[2]);
    clearHabitCache();
    const reworded = await setup(history, async (_h, _s, sentence) => sentence.replace(/^In /, "Across "));
    const r = (await reworded.get(`/habits?account=${me.accountId}`)).json().habits[0];
    expect(r.wordedBy).toBe("code");
    expect(r.sentence).toBe(habitSentenceVariants(h.habit, h.tokenSymbol)[0]);
  });

  it("drops an LLM wording that invents a number, and one that fails", async () => {
    const invented = await setup(dipHistory(8), async () => "You bought it 99 times and made 12% each time.");
    expect((await invented.get(`/habits?account=${me.accountId}`)).json().habits[0].wordedBy).toBe("code");
    clearHabitCache();
    const failed = await setup(dipHistory(8), async () => {
      throw new Error("no key");
    });
    expect((await failed.get(`/habits?account=${me.accountId}`)).json().habits[0].wordedBy).toBe("code");
  });

  it("never spends an LLM call on a caller who is not signed in", async () => {
    let calls = 0;
    const s = await setup(dipHistory(8), async (habit, symbol) => (calls++, habitSentenceVariants(habit, symbol)[2]!));
    const res = await s.anon(`/habits?account=${me.accountId}`);
    expect(res.json().habits[0].wordedBy).toBe("code");
    expect(calls).toBe(0);
  });

  it("words at most the wording limit per caller, then falls back to the code's sentence", async () => {
    let calls = 0;
    const two = twoTokenHistory();
    const s = await setup(two, async (habit, symbol) => (calls++, habitSentenceVariants(habit, symbol)[1]!), {
      rateLimits: { wording: { max: 1, windowMs: 60_000 } },
    });
    const habits = (await s.get(`/habits?account=${me.accountId}`)).json().habits as { wordedBy: string }[];
    expect(habits).toHaveLength(2);
    expect(habits.map((x) => x.wordedBy).sort()).toEqual(["code", "llm"]);
    expect(calls).toBe(1);
  });

  it("answers 429 past the /habits limit", async () => {
    const s = await setup(dipHistory(8), undefined, { rateLimits: { habits: { max: 2, windowMs: 60_000 } } });
    expect((await s.get(`/habits?account=${me.accountId}`)).statusCode).toBe(200);
    expect((await s.get(`/habits?account=${me.accountId}`)).statusCode).toBe(200);
    const third = await s.get(`/habits?account=${me.accountId}`);
    expect(third.statusCode).toBe(429);
    expect(third.json().error).toMatch(/Too many requests/);
  });

  it("answers 502 with the reason when the history cannot be read", async () => {
    const res = await (await setup(new Error("rpc HTTP 500"))).anon(`/habits?account=${me.accountId}`);
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatch(/rpc HTTP 500/);
  });

  it("rejects a bad account (an ID that is no address)", async () => {
    const s = await setup(dipHistory(8));
    expect((await s.anon("/habits?account=abc")).statusCode).toBe(400);
    expect((await s.anon("/habits?account=12345")).statusCode).toBe(400);
  });

  it("reads the wallet alone for an account without a vault", async () => {
    const calls: unknown[][] = [];
    const empty = { source: "live", trades: [], pricesByToken: {}, from: "2026-12-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", seededTxIds: [] } as HistoryResult;
    const s = await setup(empty, undefined, { history: async (...args) => (calls.push(args), empty) });
    const account = tokenAddr(0x77);
    const res = await s.anon(`/habits?account=${account}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tradeCount: 0, habits: [] });
    expect(calls).toEqual([[null, account.toLowerCase()]]);
  });
});

describe("GET /habits without an account", () => {
  it("asks for one: there is no server-side owner any more", async () => {
    const res = await (await setup(dipHistory(8))).anon("/habits");
    expect(res.statusCode).toBe(400);
  });
});
