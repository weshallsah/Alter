import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PricePointSchema, TradeSchema } from "@alter/core";
import { getHistory, loadSampleHistory, parseSwap, routerCalls, toTrade, type MirrorContractResult, type MirrorTx } from "./history.js";
import { addressToId, consensusToIso, idToAddress, txIdFromMirror, txIdForMirror } from "./mirror.js";
import { NETWORKS } from "./networks.js";
import { decodeSync, syncLogsToPrices, syncToPrice, type MirrorLog } from "./prices.js";

// Real testnet responses for the market-mover account (see the file's "about"). No network in these tests.
const fixture = JSON.parse(readFileSync(new URL("./__fixtures__/mover.testnet.json", import.meta.url), "utf8")) as {
  transactions: MirrorTx[];
  contractResults: Record<string, MirrorContractResult>;
  syncLogs: MirrorLog[];
};
const cfg = NETWORKS.testnet;
const SAUCE = "0.0.1183558";

describe("timestamps and IDs", () => {
  it("turns a consensus timestamp into an ISO string", () => {
    expect(consensusToIso("1796416889.826279368")).toBe("2026-12-04T20:41:29.826Z");
    expect(consensusToIso("1796416889")).toBe("2026-12-04T20:41:29.000Z");
    expect(consensusToIso("1796416889.5")).toBe("2026-12-04T20:41:29.500Z");
  });

  it("converts transaction IDs both ways", () => {
    expect(txIdFromMirror("0.0.11733146-1796416879-559282959")).toBe("0.0.11733146@1796416879.559282959");
    expect(txIdForMirror(txIdFromMirror("0.0.11733146-1796416879-559282959"))).toBe("0.0.11733146-1796416879-559282959");
  });

  it("maps long-zero addresses back to IDs, and nothing else", () => {
    expect(addressToId(idToAddress(SAUCE))).toBe(SAUCE);
    expect(addressToId("0xfe7cc3ceb7b1128bfc3889184e2d5561bf74bfb3")).toBeNull();
  });
});

describe("normalising a recorded router call", () => {
  it("keeps only the top-level router calls of a transactions page", () => {
    const calls = routerCalls(fixture.transactions, cfg.v1Routers);
    expect(fixture.transactions).toHaveLength(6);
    expect(calls.map((t) => t.consensus_timestamp)).toEqual(["1796416889.826279368", "1796415015.617823104"]);
  });

  it("reads a token to HBAR swap", () => {
    const tx = fixture.transactions.find((t) => t.consensus_timestamp === "1796416889.826279368")!;
    const swap = parseSwap(fixture.contractResults[tx.consensus_timestamp]!, cfg.whbarTokens)!;
    expect(swap).toEqual({ tokenIn: SAUCE, tokenOut: "HBAR", rawIn: 17_115_533_936n, rawOut: 30_512_986_110n });
    expect(toTrade(swap, 6, 8, tx)).toEqual({
      ts: "2026-12-04T20:41:29.826Z",
      tokenIn: SAUCE,
      tokenOut: "HBAR",
      amountIn: 17115.533936,
      amountOut: 305.1298611,
      txId: "0.0.11733146@1796416879.559282959",
    });
  });

  it("reads an HBAR to token swap, with the HBAR amount equal to the value sent", () => {
    const tx = fixture.transactions.find((t) => t.consensus_timestamp === "1796415015.617823104")!;
    const result = fixture.contractResults[tx.consensus_timestamp]! as MirrorContractResult & { amount: number };
    const swap = parseSwap(result, cfg.whbarTokens)!;
    expect(swap.rawIn).toBe(BigInt(result.amount));
    const trade = toTrade(swap, 8, 6, tx);
    expect(trade).toMatchObject({ tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 75.69813953, amountOut: 4268.515484 });
    expect(TradeSchema.safeParse(trade).success).toBe(true);
  });

  it("returns null for a call that is not a swap or has no Swap log", () => {
    const result = Object.values(fixture.contractResults)[0]!;
    expect(parseSwap({ ...result, function_parameters: "0xf305d719" + "00".repeat(32) }, cfg.whbarTokens)).toBeNull();
    expect(parseSwap({ ...result, logs: [] }, cfg.whbarTokens)).toBeNull();
  });
});

describe("Sync logs to prices", () => {
  it("decodes the reserves", () => {
    expect(decodeSync(fixture.syncLogs[0]!.data)).toEqual([0x6e81601be60n, 0x3e0c6871287n]);
  });

  it("prices one log as HBAR per whole token (WHBAR is token0 of the testnet SAUCE pool)", () => {
    const point = syncToPrice(fixture.syncLogs[0]!, true, 6)!;
    expect(point.at).toBe("2026-12-04T20:41:29.826Z");
    expect(point.price).toBeCloseTo(Number(0x6e81601be60n) / 1e8 / (Number(0x3e0c6871287n) / 1e6), 12);
    expect(point.price).toBeGreaterThan(0.017);
    expect(point.price).toBeLessThan(0.019);
    // The other token order, with an 8-decimal token: the raw ratio the other way round.
    expect(1 / syncToPrice(fixture.syncLogs[0]!, false, 8)!.price).toBeCloseTo(point.price * 100, 9);
  });

  it("sorts oldest first and keeps the last log of a transaction", () => {
    const [newer, older] = fixture.syncLogs as [MirrorLog, MirrorLog];
    const stale = { ...newer, index: newer.index - 2, data: older.data };
    const points = syncLogsToPrices([newer, stale, older], true, 6);
    expect(points).toHaveLength(2);
    expect(points[0]!.at < points[1]!.at).toBe(true);
    expect(points[1]).toEqual(syncToPrice(newer, true, 6));
  });

  it("skips an empty pool", () => {
    expect(syncToPrice({ ...fixture.syncLogs[0]!, data: "0x" + "0".repeat(128) }, true, 6)).toBeNull();
  });
});

describe("sample history", () => {
  it("loads, is labelled and passes the schemas", () => {
    const sample = loadSampleHistory();
    expect(sample.label).toBe("SAMPLE DATA, not read from the network");
    expect(sample.trades.length).toBeGreaterThan(0);
    expect(sample.prices[SAUCE]!.length).toBeGreaterThan(1);
    for (const t of sample.trades) expect(TradeSchema.safeParse(t).success).toBe(true);
    for (const p of sample.prices[SAUCE]!) expect(PricePointSchema.safeParse(p).success).toBe(true);
    const times = sample.trades.map((t) => t.ts);
    expect([...times].sort()).toEqual(times);
  });

  it("getHistory returns it when asked, marked as sample, without touching the network", async () => {
    const h = await getHistory("0.0.1", "testnet", { sample: true });
    expect(h.source).toBe("sample");
    expect(h.label).toContain("SAMPLE DATA");
    expect(h.trades).toEqual(loadSampleHistory().trades);
    expect(Object.keys(h.pricesByToken)).toEqual([SAUCE]);
    expect(h.from <= h.trades[0]!.ts && h.to >= h.trades[h.trades.length - 1]!.ts).toBe(true);
  });
});
