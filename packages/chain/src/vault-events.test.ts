import { describe, expect, it } from "vitest";
import { allowlistFromLogs, getVaultAllowlist, getVaultTrades, tradesFromLogs, type AllowedLog, type SoldLog, type SwappedLog } from "./vault-events.js";
import { clearTokenCache } from "./tokens.js";
import { blockTime, fakeClient, TOKEN, VAULT, type FakeLog } from "./__testing__/fake-client.js";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000a2";
const allowed = (token: string, on: boolean, blockNumber: bigint, logIndex = 0): AllowedLog => ({ blockNumber, logIndex, args: { token: token as `0x${string}`, allowed: on } });

describe("allowlistFromLogs", () => {
  it("is the tokens whose latest event allows them", () => {
    expect(allowlistFromLogs([allowed(A, true, 1n), allowed(B, true, 2n), allowed(A, false, 3n)])).toEqual([B]);
  });
  it("orders by block and then log index, whatever order the logs come in", () => {
    const logs = [allowed(A, false, 5n, 1), allowed(A, true, 5n, 2), allowed(A, true, 4n)];
    expect(allowlistFromLogs(logs)).toEqual([A]);
    expect(allowlistFromLogs([...logs].reverse())).toEqual([A]);
    expect(allowlistFromLogs([allowed(A, true, 5n, 2), allowed(A, false, 5n, 3)])).toEqual([]);
  });
  it("lowercases addresses and is empty without logs", () => {
    expect(allowlistFromLogs([allowed("0x00000000000000000000000000000000000000AB", true, 1n)])).toEqual(["0x00000000000000000000000000000000000000ab"]);
    expect(allowlistFromLogs([])).toEqual([]);
  });
});

const swapped = (blockNumber: bigint, tokenOut: string, amountIn: bigint, amountOut: bigint, logIndex = 0): SwappedLog => ({
  blockNumber,
  logIndex,
  transactionHash: `0xswap${blockNumber}`,
  args: { tokenOut: tokenOut as `0x${string}`, amountIn, amountOut },
});
const sold = (blockNumber: bigint, tokenIn: string, amountIn: bigint, ethOut: bigint, logIndex = 0): SoldLog => ({
  blockNumber,
  logIndex,
  transactionHash: `0xsold${blockNumber}`,
  args: { tokenIn: tokenIn as `0x${string}`, amountIn, ethOut },
});
const ctx = { decimals: () => 6, timestamp: (b: bigint) => blockTime(b) };

describe("tradesFromLogs", () => {
  it("turns a Swapped log into an ETH-for-token trade in whole units", () => {
    const [t] = tradesFromLogs({ swapped: [swapped(10n, TOKEN, 10n ** 14n, 2_500_000n)], sold: [] }, ctx);
    expect(t).toEqual({
      ts: new Date(blockTime(10) * 1000).toISOString(),
      tokenIn: "ETH",
      tokenOut: TOKEN,
      amountIn: 0.0001,
      amountOut: 2.5,
      txId: "0xswap10",
    });
  });
  it("turns a Sold log into a token-for-ETH trade", () => {
    const [t] = tradesFromLogs({ swapped: [], sold: [sold(11n, TOKEN, 2_000_000n, 5n * 10n ** 13n)] }, ctx);
    expect(t).toMatchObject({ tokenIn: TOKEN, tokenOut: "ETH", amountIn: 2, amountOut: 0.00005, txId: "0xsold11" });
  });
  it("merges both kinds oldest first and drops a trade that rounds to nothing", () => {
    const out = tradesFromLogs(
      { swapped: [swapped(20n, TOKEN, 10n ** 14n, 1_000_000n), swapped(5n, TOKEN, 10n ** 14n, 0n)], sold: [sold(12n, TOKEN, 1_000_000n, 10n ** 13n), sold(20n, TOKEN, 1_000_000n, 10n ** 13n, 1)] },
      ctx,
    );
    expect(out.map((t) => t.txId)).toEqual(["0xsold12", "0xswap20", "0xsold20"]);
  });
});

const log = (eventName: string, blockNumber: bigint, args: Record<string, unknown>, logIndex = 0): FakeLog => ({
  address: VAULT,
  blockNumber,
  logIndex,
  transactionHash: `0xtx${blockNumber}`,
  eventName,
  args,
});

describe("reading a vault's logs", () => {
  it("rebuilds the allowlist from the deploy block, in windows the provider accepts", async () => {
    const client = fakeClient({
      latest: 1000n,
      deployBlock: 100n,
      maxLogRange: 200n,
      logs: [log("TokenAllowedSet", 150n, { token: A, allowed: true }), log("TokenAllowedSet", 700n, { token: B, allowed: true }), log("TokenAllowedSet", 900n, { token: A, allowed: false })],
    });
    expect(await getVaultAllowlist(VAULT, { client })).toEqual([B]);
    const reads = client.calls.filter((c) => c.method === "getLogs");
    expect(Math.min(...reads.map((c) => Number(c.args[0])))).toBe(100);
    expect(Math.max(...reads.map((c) => Number(c.args[1])))).toBe(1000);
  });

  it("reads the vault's trades with token decimals and block times", async () => {
    clearTokenCache();
    const client = fakeClient({
      latest: 500n,
      deployBlock: 1n,
      tokenDecimals: 6,
      tokenSymbol: "T",
      logs: [
        log("Swapped", 40n, { caller: "0xa", tokenOut: TOKEN, amountIn: 10n ** 14n, amountOut: 3_000_000n, byOwner: false }),
        log("Sold", 60n, { caller: "0xa", tokenIn: TOKEN, amountIn: 1_000_000n, ethOut: 4n * 10n ** 13n, byOwner: true }),
      ],
    });
    const trades = await getVaultTrades(VAULT, { client, fromBlock: 1n });
    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({ tokenIn: "ETH", tokenOut: TOKEN, amountIn: 0.0001, amountOut: 3, txId: "0xtx40", ts: new Date(blockTime(40) * 1000).toISOString() });
    expect(trades[1]).toMatchObject({ tokenIn: TOKEN, tokenOut: "ETH", amountIn: 1, amountOut: 0.00004 });
  });

  it("is empty for a vault with no trades", async () => {
    expect(await getVaultTrades(VAULT, { client: fakeClient({ latest: 300n, deployBlock: 1n }) })).toEqual([]);
  });
});
