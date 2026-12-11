import { beforeEach, describe, expect, it } from "vitest";
import { getHistory, loadSampleHistory } from "./history.js";
import { clearPairCache } from "./market.js";
import { clearTokenCache } from "./tokens.js";
import { blockTime, fakeClient, PAIR, setEnv, TOKEN, VAULT, type FakeLog } from "./__testing__/fake-client.js";

const ETH = 10n ** 18n;
const swapLog = (blockNumber: bigint): FakeLog => ({
  address: VAULT,
  blockNumber,
  logIndex: 0,
  transactionHash: `0xswap${blockNumber}`,
  eventName: "Swapped",
  args: { caller: "0xa", tokenOut: TOKEN, amountIn: 10n ** 14n, amountOut: 2n * ETH, byOwner: false },
});
const syncLog = (blockNumber: bigint, eth: bigint): FakeLog => ({
  address: PAIR,
  blockNumber,
  logIndex: 0,
  transactionHash: `0xsync${blockNumber}`,
  eventName: "Sync",
  args: { reserve0: eth, reserve1: 1000n * ETH },
});

describe("sample history", () => {
  it("is labelled, address-based and has prices around its trades", () => {
    const s = loadSampleHistory();
    expect(s.label).toMatch(/SAMPLE DATA/);
    expect(s.trades.length).toBeGreaterThan(5);
    const addr = /^0x[0-9a-f]{40}$/;
    expect(s.trades.every((t) => [t.tokenIn, t.tokenOut].includes("ETH") && [t.tokenIn, t.tokenOut].some((x) => addr.test(x)) && /^0x[0-9a-f]+$/.test(t.txId))).toBe(true);
    const [token, prices] = Object.entries(s.prices)[0]!;
    expect(prices.length).toBeGreaterThan(10);
    expect(prices[0]!.at < s.trades[0]!.ts && prices[prices.length - 1]!.at > s.trades[s.trades.length - 1]!.ts).toBe(true);
    expect(token).toMatch(addr);
  });

  it("is returned by getHistory without any chain read", async () => {
    const h = await getHistory(VAULT, { sample: true, client: {} as never });
    expect(h.source).toBe("sample");
    expect(h.seededTxIds).toEqual([]);
    expect(h.from < h.to).toBe(true);
  });
});

describe("live history", () => {
  beforeEach(() => {
    setEnv();
    clearPairCache();
    clearTokenCache();
  });

  it("is the vault's own trades with the pool prices around them, and marks seeded ones", async () => {
    const client = fakeClient({
      latest: 1000n,
      deployBlock: 1n,
      tokenSymbol: "T",
      logs: [swapLog(300n), swapLog(500n), syncLog(250n, 10n ** 16n), syncLog(300n, 11n * 10n ** 15n), syncLog(500n, 12n * 10n ** 15n)],
    });
    const h = await getHistory(VAULT, { client, seeded: ["0xswap300"], to: new Date(blockTime(1000) * 1000), from: new Date(blockTime(100) * 1000) });
    expect(h.source).toBe("live");
    expect(h.trades.map((t) => t.txId)).toEqual(["0xswap300", "0xswap500"]);
    expect(h.seededTxIds).toEqual(["0xswap300"]);
    expect(h.pricesByToken[TOKEN]!.length).toBe(3);
  });

  it("says so when the vault has no trades", async () => {
    const h = await getHistory(VAULT, { client: fakeClient({ latest: 400n, deployBlock: 1n }) });
    expect(h.trades).toEqual([]);
    expect(h.note).toMatch(/no trades/);
  });

  it("notes a traded token that has no pool instead of failing", async () => {
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, tokenSymbol: "T", hasPair: false, logs: [swapLog(300n)] });
    const h = await getHistory(VAULT, { client });
    expect(h.trades).toHaveLength(1);
    expect(h.pricesByToken[TOKEN]).toEqual([]);
    expect(h.note).toMatch(/no Uniswap V2 ETH pool/);
  });

  it("keeps the most recent trades up to the limit", async () => {
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, tokenSymbol: "T", hasPair: false, logs: [swapLog(300n), swapLog(500n), swapLog(700n)] });
    const h = await getHistory(VAULT, { client, limit: 2 });
    expect(h.trades.map((t) => t.txId)).toEqual(["0xswap500", "0xswap700"]);
  });
});
