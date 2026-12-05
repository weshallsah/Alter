import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { HABIT_DEFAULTS, readAppConfig, readHabitSettings } from "./config.js";
import type { HistoryResult } from "./deps.js";
import { historyForMode } from "./routes/habits.js";
import { clearTokenCache } from "./tokens.js";

// No network: the vault allows two tokens, and the mirror node knows them.
vi.mock("@alter/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alter/chain")>()),
  getVaultAllowlist: async () => ["0.0.1183558", "0.0.42"],
  getToken: async (tokenId: string) =>
    tokenId === "0.0.42"
      ? { tokenId, address: "0x", symbol: "<b>x</b>", name: "Odd token", decimals: 8 }
      : { tokenId, address: "0x", symbol: "SAUCE", name: "SAUCE", decimals: 6 },
}));

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  clearTokenCache();
});

describe("readHabitSettings", () => {
  it("uses the shipped defaults when nothing is set", () => {
    expect(readHabitSettings({})).toEqual(HABIT_DEFAULTS);
  });

  it("reads every threshold from the environment", () => {
    const s = readHabitSettings({ HABIT_WINDOWS_MIN: "15, 5,5", HABIT_MIN_DIP_PCT: "0.3", HABIT_MIN_TRADES: "8", HABIT_MAX_EXPOSURE_PCT: "25" });
    expect(s).toEqual({ windowsMin: [5, 15], minDipPct: 0.3, minTrades: 8, maxExposurePct: 25 });
  });

  it("falls back to the default on a bad value and says so", () => {
    const warnings: string[] = [];
    const s = readHabitSettings({ HABIT_WINDOWS_MIN: "1,abc", HABIT_MIN_TRADES: "1", HABIT_MAX_EXPOSURE_PCT: "150" }, warnings);
    expect(s).toEqual(HABIT_DEFAULTS);
    expect(warnings).toHaveLength(3);
  });
});

describe("readAppConfig", () => {
  it("takes the network, HashScan base, vault and demo flag from config", () => {
    process.env.HEDERA_NETWORK = "testnet";
    process.env.HASHSCAN_URL = "https://scan.example/";
    process.env.SMART_WALLET_ID = "0.0.11740560";
    process.env.SMART_WALLET_ADDRESS = "0xfbff1593c17a33320c6e6e39de545fc5e38f265a";
    process.env.ALTER_DEMO = "1";
    const c = readAppConfig();
    expect(c).toMatchObject({
      network: "testnet",
      hashscanUrl: "https://scan.example/testnet",
      vault: { id: "0.0.11740560", address: "0xfbff1593c17a33320c6e6e39de545fc5e38f265a" },
      demo: true,
    });
    process.env.ALTER_DEMO = "";
    expect(readAppConfig().demo).toBe(false);
  });
});

describe("GET /config", () => {
  it("lists the vault's allowed tokens with mirror-node details", async () => {
    process.env.SMART_WALLET_ADDRESS = "0xfbff1593c17a33320c6e6e39de545fc5e38f265a";
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "GET", url: "/config" });
    expect(res.statusCode).toBe(200);
    expect(res.json().tokens).toEqual([
      { tokenId: "0.0.1183558", symbol: "SAUCE", name: "SAUCE", decimals: 6 },
      // A symbol that is not short and plain is shown as the token ID.
      { tokenId: "0.0.42", symbol: "0.0.42", name: "Odd token", decimals: 8 },
    ]);
  });

  it("has no tokens, and no fallback, when no vault is configured", async () => {
    delete process.env.SMART_WALLET_ADDRESS;
    const app = buildApp({ checkDb: async () => true });
    expect((await app.inject({ method: "GET", url: "/config" })).json().tokens).toEqual([]);
  });
});

describe("historyForMode", () => {
  const trade = (txId: string) => ({ ts: "2026-12-01T10:00:00.000Z", tokenIn: "HBAR", tokenOut: "0.0.1183558", amountIn: 1, amountOut: 50, txId });
  const history: HistoryResult = {
    source: "live",
    trades: [trade("a"), trade("b"), trade("c")],
    pricesByToken: {},
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-02T00:00:00.000Z",
    seededTxIds: ["b", "c"],
  };

  it("keeps seeded trades, labelled, in demo mode", () => {
    expect(historyForMode(history, true)).toBe(history);
  });

  it("drops seeded trades outside demo mode and counts them", () => {
    const out = historyForMode(history, false);
    expect(out.trades.map((t) => t.txId)).toEqual(["a"]);
    expect(out.seededTxIds).toEqual([]);
    expect(out.hiddenSeededCount).toBe(2);
  });

  it("refuses the saved sample outside demo mode", () => {
    expect(() => historyForMode({ ...history, source: "sample" }, false)).toThrow(/demo mode/);
  });
});

describe("GET /cards outside demo mode", () => {
  it("hides the evidence of a card learned from seeded trades", async () => {
    process.env.ALTER_DEMO = "";
    const row = {
      id: randomUUID(),
      sourceText: "habit",
      conditions: { priceChangePct: -0.4, windowMin: 1, minMinutesSinceLastTrade: 1, maxExposurePct: 50 },
      action: { tokenOut: "0.0.1183558", sizeAmount: 1 },
      status: "paused",
      habit: null,
      evidenceHash: "h",
      seeded: true,
      evidence: { supportingTrades: 16, from: "2026-12-04T21:34:54.000Z", to: "2026-12-04T22:02:57.000Z", lastObserved: "2026-12-04T22:02:57.000Z", backtest: null },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const chain = (value: unknown) => ({ from: () => ({ orderBy: async () => value, innerJoin: () => Promise.resolve([]) }) });
    const db = { select: () => chain([row]) };
    const app = buildApp({ checkDb: async () => true, db: db as never });
    const res = await app.inject({ method: "GET", url: "/cards" });
    expect(res.statusCode).toBe(200);
    expect(res.json().cards[0]).toMatchObject({ evidence: null, evidenceSource: "seeded-hidden" });
  });
});
