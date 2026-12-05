import { randomUUID } from "node:crypto";
import type { PricePoint, Trade } from "@alter/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { cardsToPause } from "./card-arming.js";
import type { HistoryResult } from "./deps.js";
import { analyse, clearHabitCache } from "./routes/habits.js";

// No network in tests: the token lookup answers SAUCE.
vi.mock("@alter/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alter/chain")>()),
  getToken: async (tokenId: string) => ({ tokenId, address: "0x0000000000000000000000000000000000120f46", symbol: "SAUCE", name: "SAUCE", decimals: 6 }),
}));

const SAUCE = "0.0.1183558";
const OTHER = "0.0.777";
const conditions = { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 1, maxExposurePct: 100 };

type Row = Record<string, unknown> & { id: string; status: string; action: { tokenOut: string; sizeAmount: number }; habit: unknown };
const chatCard = (status = "armed", tokenOut = SAUCE): Row => ({
  id: randomUUID(),
  sourceText: "When SAUCE falls 0.5% within 1 minute, buy 0.5 HBAR of it.",
  conditions,
  action: { tokenOut, sizeAmount: 0.5 },
  status,
  habit: null,
  evidenceHash: null,
  seeded: false,
  evidence: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});
const habitCard = (status = "armed", tokenOut = SAUCE): Row => ({ ...chatCard(status, tokenOut), sourceText: "You bought SAUCE 8 times", habit: { token: tokenOut } });

describe("cardsToPause: one armed card per token, whatever made it", () => {
  it("arming a habit card pauses an armed chat card", () => {
    const chat = chatCard();
    expect(cardsToPause([chat], SAUCE)).toEqual([chat]);
  });

  it("arming a chat card pauses an armed habit card", () => {
    const habit = habitCard();
    expect(cardsToPause([habit], SAUCE)).toEqual([habit]);
  });

  it("leaves paused cards, other tokens and the card being armed alone", () => {
    const keep = chatCard();
    expect(cardsToPause([chatCard("paused"), habitCard("armed", OTHER), keep], SAUCE, keep.id)).toEqual([]);
  });
});

/** An in-memory cards table behind drizzle's select/update/insert, reading `column = value` conditions. */
function fakeDb(rows: Row[]) {
  const match = (cond: { queryChunks?: { constructor: { name: string }; name?: string; value?: unknown }[] } | undefined) => {
    const chunks = cond?.queryChunks ?? [];
    const col = chunks.find((q) => q.constructor.name !== "StringChunk" && q.constructor.name !== "Param" && q.name);
    const param = chunks.find((q) => q.constructor.name === "Param");
    if (!col || !param) throw new Error("fake db: only `column = value` conditions are supported");
    return (r: Row) => r[col.name!] === param.value;
  };
  const tx = {
    select: () => ({ from: () => ({ where: async (c: never) => rows.filter(match(c)) }) }),
    update: () => ({
      set: (v: Partial<Row>) => ({
        where: (c: never) => {
          const hits = rows.filter(match(c));
          for (const r of hits) Object.assign(r, v);
          return Object.assign(Promise.resolve(), { returning: async () => hits });
        },
      }),
    }),
    insert: () => ({
      values: (v: Partial<Row>) => ({
        returning: async () => {
          const row = { ...chatCard("draft"), ...v, id: randomUUID() } as Row;
          rows.push(row);
          return [row];
        },
      }),
    }),
  };
  return { ...tx, transaction: async <T,>(fn: (t: typeof tx) => Promise<T>) => fn(tx) };
}

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
/** Eight buys of 2 HBAR, each ten seconds after a 0.6% drop: one habit for SAUCE. */
function dipHistory(): HistoryResult {
  const prices: PricePoint[] = [{ at: iso(T0 - 600_000), price: 0.02 }];
  const trades: Trade[] = [];
  for (let i = 0; i < 8; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t), price: 0.02 * 0.994 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 2, amountOut: 100, txId: `0.0.5@${1000 + i}.000000001` });
    prices.push({ at: iso(t + 10_000), price: 0.02 * 0.9941 });
    prices.push({ at: iso(t + 40_000), price: 0.02 });
  }
  return { source: "live", trades, pricesByToken: { [SAUCE]: prices }, from: iso(T0 - 600_000), to: iso(T0 + 8 * 180_000) };
}

describe("both routes apply the rule", () => {
  const ownerBefore = process.env.OWNER_ACCOUNT_ID;
  afterEach(() => {
    clearHabitCache();
    if (ownerBefore === undefined) delete process.env.OWNER_ACCOUNT_ID;
    else process.env.OWNER_ACCOUNT_ID = ownerBefore;
  });

  it("POST /habits/arm pauses an armed chat card for the same token", async () => {
    process.env.OWNER_ACCOUNT_ID = "0.0.5";
    const chat = chatCard();
    const elsewhere = chatCard("armed", OTHER);
    const rows = [chat, elsewhere];
    const history = dipHistory();
    const app = buildApp({ checkDb: async () => true, db: fakeDb(rows) as never, history: async () => history, tokenSymbol: async () => "SAUCE" });
    const [found] = await analyse(history, "testnet", async () => "SAUCE");
    const res = await app.inject({ method: "POST", url: "/habits/arm", payload: { token: SAUCE, evidenceHash: found!.evidenceHash } });
    expect(res.statusCode).toBe(201);
    expect(chat.status).toBe("paused");
    expect(elsewhere.status).toBe("armed");
    expect(rows.filter((r) => r.status === "armed" && r.action.tokenOut === SAUCE)).toHaveLength(1);
  });

  it("POST /cards (a confirmed chat card) pauses an armed habit card for the same token", async () => {
    const habit = habitCard();
    const rows = [habit];
    const app = buildApp({ checkDb: async () => true, db: fakeDb(rows) as never });
    const { id: _id, status: _s, habit: _h, evidenceHash: _e, seeded: _sd, evidence: _ev, createdAt: _c, updatedAt: _u, ...input } = chatCard();
    const res = await app.inject({ method: "POST", url: "/cards", payload: { ...input, confirmed: true } });
    expect(res.statusCode).toBe(201);
    expect(habit.status).toBe("paused");
    expect(rows.filter((r) => r.status === "armed" && r.action.tokenOut === SAUCE)).toHaveLength(1);
  });

  it("PATCH /cards/:id/status re-arming one card pauses the other", async () => {
    const habit = habitCard();
    const chat = chatCard("paused");
    const app = buildApp({ checkDb: async () => true, db: fakeDb([habit, chat]) as never });
    const res = await app.inject({ method: "PATCH", url: `/cards/${chat.id}/status`, payload: { status: "armed" } });
    expect(res.statusCode).toBe(200);
    expect(chat.status).toBe("armed");
    expect(habit.status).toBe("paused");
  });
});
