import { beforeEach, describe, expect, it } from "vitest";
import { clearPairCache } from "./market.js";
import { PRICE_MAX_POINTS, clearSyncCache, readPoolPriceSeries, readPoolPrices, syncLogsToPrices, syncToPrice, type SyncLog } from "./prices.js";
import { clearTokenCache } from "./tokens.js";
import { blockTime, fakeClient, GENESIS, PAIR, setEnv, TOKEN, type FakeLog } from "./__testing__/fake-client.js";

const sync = (blockNumber: bigint, reserve0: bigint, reserve1: bigint, logIndex = 0): SyncLog => ({ blockNumber, logIndex, args: { reserve0, reserve1 } });
const ts = (b: bigint) => blockTime(b);
const ETH = 10n ** 18n;

describe("Sync logs as prices", () => {
  it("is ETH per whole token, whichever side WETH is on", () => {
    // 0.01 ETH against 1000 tokens: 0.00001 ETH each.
    const a = syncToPrice(sync(1n, 10n ** 16n, 1000n * ETH), true, 18, GENESIS);
    const b = syncToPrice(sync(1n, 1000n * ETH, 10n ** 16n), false, 18, GENESIS);
    expect(a!.price).toBeCloseTo(0.00001, 12);
    expect(b!.price).toBeCloseTo(0.00001, 12);
    expect(a!.at).toBe(new Date(GENESIS * 1000).toISOString());
  });

  it("is null while a reserve is 0", () => {
    expect(syncToPrice(sync(1n, 0n, 5n), true, 18, GENESIS)).toBeNull();
    expect(syncToPrice(sync(1n, 5n, 0n), true, 18, GENESIS)).toBeNull();
  });

  it("folds logs into a series oldest first, the last log of a block winning", () => {
    const logs = [sync(30n, 12n * 10n ** 15n, 1000n * ETH), sync(10n, 10n ** 16n, 1000n * ETH), sync(20n, 11n * 10n ** 15n, 1000n * ETH, 1), sync(20n, 5n * 10n ** 15n, 1000n * ETH, 0)];
    const series = syncLogsToPrices(logs, true, 18, ts);
    expect(series.map((p) => p.at)).toEqual([10n, 20n, 30n].map((b) => new Date(blockTime(b) * 1000).toISOString()));
    expect(series.map((p) => Number(p.price.toFixed(8)))).toEqual([0.00001, 0.000011, 0.000012]);
  });

  it("skips empty-reserve logs and is empty without logs", () => {
    expect(syncLogsToPrices([sync(1n, 0n, 0n)], true, 18, ts)).toEqual([]);
    expect(syncLogsToPrices([], true, 18, ts)).toEqual([]);
  });
});

const syncLog = (blockNumber: bigint, eth: bigint, logIndex = 0): FakeLog => ({
  address: PAIR,
  blockNumber,
  logIndex,
  transactionHash: `0xtx${blockNumber}`,
  eventName: "Sync",
  args: { reserve0: eth, reserve1: 1000n * ETH },
});
const dateAt = (block: number) => new Date(blockTime(block) * 1000);

describe("reading a pool's price series", () => {
  beforeEach(() => {
    setEnv();
    clearSyncCache();
    clearPairCache();
    clearTokenCache();
  });

  it("reads the Sync logs inside the range and prices them", async () => {
    const client = fakeClient({
      latest: 1000n,
      tokenSymbol: "T",
      maxLogRange: 200n,
      logs: [syncLog(100n, 10n ** 16n), syncLog(300n, 11n * 10n ** 15n), syncLog(700n, 12n * 10n ** 15n), syncLog(950n, 13n * 10n ** 15n)],
    });
    const series = await readPoolPriceSeries(TOKEN, { from: dateAt(200), to: dateAt(800) }, { client });
    expect(series.truncated).toBe(false);
    expect(series.points.map((p) => Number(p.price.toFixed(8)))).toEqual([0.000011, 0.000012]);
    expect(series.from).toBe(dateAt(200).toISOString());
    expect(series.to).toBe(dateAt(800).toISOString());
  });

  it("cuts a range longer than maxDays to the most recent part and says so", async () => {
    const client = fakeClient({ latest: 1000n, tokenSymbol: "T", logs: [syncLog(100n, 10n ** 16n), syncLog(900n, 12n * 10n ** 15n)] });
    // 400 blocks are 800 seconds; allow only 500 seconds' worth by asking for a tiny window through maxDays.
    const series = await readPoolPriceSeries(TOKEN, { from: dateAt(0), to: dateAt(1000) }, { client, maxDays: 500 / 86_400 });
    expect(series.truncated).toBe(true);
    expect(series.points).toHaveLength(1);
    expect(series.points[0]!.at).toBe(dateAt(900).toISOString());
    expect(series.from).toBe(series.points[0]!.at);
  });

  it("keeps only the most recent maxPoints", async () => {
    const logs = [100n, 200n, 300n, 400n].map((b, i) => syncLog(b, (10n + BigInt(i)) * 10n ** 15n));
    const client = fakeClient({ latest: 1000n, tokenSymbol: "T", logs });
    const series = await readPoolPriceSeries(TOKEN, { from: dateAt(50), to: dateAt(500) }, { client, maxPoints: 2 });
    expect(series.truncated).toBe(true);
    expect(series.points.map((p) => Number(p.price.toFixed(8)))).toEqual([0.000012, 0.000013]);
    expect(PRICE_MAX_POINTS).toBeGreaterThan(2);
  });

  it("returns just the points through readPoolPrices, and nothing for a quiet pool", async () => {
    const client = fakeClient({ latest: 1000n, tokenSymbol: "T", logs: [] });
    expect(await readPoolPrices(TOKEN, { from: dateAt(0), to: dateAt(900) }, { client })).toEqual([]);
  });
});

import { syncLogsCached } from "./prices.js";

describe("syncLogsCached", () => {
  it("reads a range once, then only the new tail", async () => {
    clearSyncCache();
    const calls: Array<[bigint, bigint]> = [];
    const log = (n: bigint) => ({ blockNumber: n, logIndex: 0, args: { reserve0: 1n, reserve1: 1n } });
    const fetch = async (a: bigint, b: bigint) => {
      calls.push([a, b]);
      return [a, b].map(log);
    };
    expect((await syncLogsCached("0xp", 100n, 200n, fetch)).length).toBe(2);
    expect((await syncLogsCached("0xp", 100n, 200n, fetch)).length).toBe(2);
    expect((await syncLogsCached("0xp", 120n, 260n, fetch)).map((l) => l.blockNumber)).toEqual([200n, 201n, 260n]);
    expect(calls).toEqual([[100n, 200n], [201n, 260n]]);
  });
});
