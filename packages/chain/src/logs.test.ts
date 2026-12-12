import { describe, expect, it } from "vitest";
import { blockAtOrBefore, blockTimestamps, findDeployBlock, getLogsChunked, rangeLimitFrom } from "./logs.js";
import { blockTime, fakeClient, GENESIS } from "./__testing__/fake-client.js";

describe("rangeLimitFrom", () => {
  it("reads the range a provider allows from its error", () => {
    expect(rangeLimitFrom(new Error("eth_getLogs is limited to a 200 range"))).toBe(200);
    expect(rangeLimitFrom(new Error("query exceeds max block range 500"))).toBe(500);
    expect(rangeLimitFrom(new Error("block range is too wide: max 1000 blocks"))).toBe(1000);
  });
  it("is null for errors that are not about the range", () => {
    expect(rangeLimitFrom(new Error("fetch failed"))).toBeNull();
    expect(rangeLimitFrom("nope")).toBeNull();
  });
});

describe("getLogsChunked", () => {
  it("covers the range in windows of at most maxRange, inclusive, and joins them oldest first", async () => {
    const asked: [bigint, bigint][] = [];
    const out = await getLogsChunked(
      async (a, b) => {
        asked.push([a, b]);
        // Answer out of order: later windows finish first.
        await new Promise((r) => setTimeout(r, Number(10n - a / 100n)));
        return [a];
      },
      0n,
      450n,
      { maxRange: 100, concurrency: 3 },
    );
    expect(asked.slice().sort((x, y) => Number(x[0] - y[0]))).toEqual([[0n, 99n], [100n, 199n], [200n, 299n], [300n, 399n], [400n, 450n]]);
    expect(out).toEqual([0n, 100n, 200n, 300n, 400n]);
  });

  it("is empty for an empty range and one request for a one-block range", async () => {
    expect(await getLogsChunked(async () => [1], 5n, 4n)).toEqual([]);
    const asked: unknown[] = [];
    await getLogsChunked(async (a, b) => (asked.push([a, b]), []), 7n, 7n);
    expect(asked).toEqual([[7n, 7n]]);
  });

  it("cuts a window the provider refuses to the size it names", async () => {
    const client = fakeClient({ maxLogRange: 50n, logs: [] });
    const out = await getLogsChunked((a, b) => client.getLogs({ address: "0x1", fromBlock: a, toBlock: b, event: { name: "E" } as never }), 0n, 199n, { maxRange: 1000 });
    expect(out).toEqual([]);
    const widths = client.calls.filter((c) => c.method === "getLogs").map((c) => Number((c.args[1] as bigint) - (c.args[0] as bigint) + 1n));
    expect(widths[0]).toBe(200); // the first try, refused
    expect(widths.slice(1).every((w) => w <= 50)).toBe(true);
    expect(widths.slice(1).reduce((x, y) => x + y, 0)).toBe(200);
  });

  it("rethrows any other error", async () => {
    await expect(getLogsChunked(async () => { throw new Error("boom"); }, 0n, 10n)).rejects.toThrow("boom");
  });
});

describe("findDeployBlock", () => {
  it("finds the first block with code by binary search", async () => {
    const client = fakeClient({ latest: 1000n, deployBlock: 737n });
    expect(await findDeployBlock("0x00000000000000000000000000000000000000f1", client)).toBe(737n);
    expect(client.calls.filter((c) => c.method === "getCode").length).toBeLessThan(15);
  });
  it("is cached per address, and throws for an address without code", async () => {
    const client = fakeClient({ latest: 100n, deployBlock: 5n });
    await findDeployBlock("0x00000000000000000000000000000000000000f2", client);
    const before = client.calls.length;
    expect(await findDeployBlock("0x00000000000000000000000000000000000000F2", client)).toBe(5n);
    expect(client.calls.length).toBe(before);
    await expect(findDeployBlock("0x00000000000000000000000000000000000000f3", fakeClient({ latest: 100n }))).rejects.toThrow(/no contract code/);
  });
});

describe("blocks and time", () => {
  it("reads each distinct block's timestamp once", async () => {
    const client = fakeClient({ latest: 100n });
    const times = await blockTimestamps(client, [5n, 5n, 7n, 9n]);
    expect(times.get(5n)).toBe(blockTime(5));
    expect(times.get(9n)).toBe(blockTime(9));
    expect(client.calls.filter((c) => c.method === "getBlock").length).toBe(3);
  });
  it("finds the last block at or before a time", async () => {
    const client = fakeClient({ latest: 1000n });
    expect(await blockAtOrBefore(client, GENESIS + 2 * 400 + 1)).toBe(400n);
    expect(await blockAtOrBefore(client, GENESIS + 2 * 400)).toBe(400n);
    expect(await blockAtOrBefore(client, GENESIS - 100)).toBe(0n);
    expect(await blockAtOrBefore(client, GENESIS + 10_000_000)).toBe(1000n);
  });
  it("copes with a node that has pruned old blocks", async () => {
    const real = fakeClient({ latest: 1000n });
    const pruned = {
      ...real,
      getBlock: async (a: { blockNumber: bigint }) => {
        if (a.blockNumber < 300n) throw new Error("pruned history unavailable: requested 5, earliest available 300");
        return (real as unknown as { getBlock(a: unknown): Promise<unknown> }).getBlock(a);
      },
    } as typeof real;
    expect(await blockAtOrBefore(pruned, GENESIS + 2 * 400 + 1)).toBe(400n);
  });
});

describe("configuration is read at call time", () => {
  const saved = process.env.BASE_LOGS_MAX_RANGE;
  const requests = async () => {
    const asked: unknown[] = [];
    await getLogsChunked(async (a, b) => (asked.push([a, b]), []), 0n, 49_999n);
    return asked.length;
  };
  it("uses 200 blocks by default and far fewer, larger requests with BASE_LOGS_MAX_RANGE=10000", async () => {
    try {
      delete process.env.BASE_LOGS_MAX_RANGE;
      expect(await requests()).toBe(250);
      process.env.BASE_LOGS_MAX_RANGE = "10000";
      expect(await requests()).toBe(5);
      process.env.BASE_LOGS_MAX_RANGE = "nonsense";
      expect(await requests()).toBe(250);
    } finally {
      if (saved === undefined) delete process.env.BASE_LOGS_MAX_RANGE;
      else process.env.BASE_LOGS_MAX_RANGE = saved;
    }
  });
});
