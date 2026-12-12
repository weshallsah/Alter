// Acceptance tests, docs/exits/contract.md §9 stage 6 (apps/api exit-moves): §4.1 the real syncMoves. The hashes must
// reach typicalMovePct, or every live plan is "default". Fake io, no chain. Red until stage 6.
import { exitLines, typicalMovePct } from "@alter/core";
import { beforeEach, describe, expect, it } from "vitest";
import { clearSyncMovesCache, defaultSyncMoves, readSyncMoves, type SyncMoveLog, type SyncMovesIo } from "./exit-moves.js";

const TOKEN = "0x00000000000000000000000000000000000000aa";
const PAIR = "0x00000000000000000000000000000000000000bb";
const E18 = 10n ** 18n;
/** 2026-01-01T00:00:00Z, the start of a 4-hour window. */
const T0 = Date.parse("2026-01-01T00:00:00Z") / 1000;
const H4 = 4 * 3600;
const hex = (s: string) => `0x${s.padStart(64, "0")}`;

/**
 * A recorded log set shaped like M6 (§8), as the node returns it: 6 windows; in each, another trader's swap moves the
 * ETH reserve +2%, and in windows 0–3 this vault's own swap then moves it +10%. Block b is mined at T0 + times[b].
 */
function recorded() {
  const logs: SyncMoveLog[] = [];
  const times = new Map<bigint, number>();
  let eth = 100n * E18;
  const token = 100_000n * E18;
  for (let k = 0; k < 6; k++) {
    const b = BigInt(100 + k * 10);
    times.set(b, T0 + k * H4 + 600);
    logs.push({ blockNumber: b, logIndex: 0, transactionHash: hex(`a${k}`), reserveEth: eth, reserveToken: token });
    eth = (eth * 102n) / 100n;
    times.set(b + 1n, T0 + k * H4 + 1200);
    logs.push({ blockNumber: b + 1n, logIndex: 0, transactionHash: hex(`b${k}`), reserveEth: eth, reserveToken: token });
    if (k < 4) {
      eth = (eth * 110n) / 100n;
      times.set(b + 2n, T0 + k * H4 + 1800);
      logs.push({ blockNumber: b + 2n, logIndex: 0, transactionHash: hex(`c${k}`), reserveEth: eth, reserveToken: token });
    }
  }
  const own = new Set([0, 1, 2, 3].map((k) => hex(`c${k}`)));
  return { logs, times, own };
}

function fakeIo(set: ReturnType<typeof recorded>, calls: { logs: [bigint, bigint][] }): SyncMovesIo {
  return {
    pairOf: async () => ({ pair: PAIR, decimals: 18 }),
    blocks: async () => ({ from: 100n, to: 200n }),
    logs: async (_pair, from, to) => {
      calls.logs.push([from, to]);
      return set.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to);
    },
    times: async (blocks) => new Map(blocks.map((b) => [b, set.times.get(b)!])),
  };
}

beforeEach(() => {
  clearSyncMovesCache();
});

describe("readSyncMoves", () => {
  it("keeps every log's hash, lower case, oldest first, with the block's time", async () => {
    const set = recorded();
    const points = await readSyncMoves(TOKEN, { from: new Date(T0 * 1000), to: new Date((T0 + 6 * H4) * 1000) }, fakeIo(set, { logs: [] }));
    expect(points).toHaveLength(16);
    expect(points.every((p) => typeof p.txHash === "string" && p.txHash === p.txHash.toLowerCase())).toBe(true);
    expect(points[0]).toEqual({ at: "2026-01-01T00:10:00.000Z", price: 0.001, txHash: hex("a0") });
    expect(points[1]!.price).toBeCloseTo(0.00102, 15);
  });

  it("a log with no hash gives txHash null; a 0 reserve is left out", async () => {
    const set = recorded();
    set.logs[0] = { ...set.logs[0]!, transactionHash: null };
    set.logs[1] = { ...set.logs[1]!, reserveEth: 0n };
    const points = await readSyncMoves(TOKEN, { from: new Date(T0 * 1000), to: new Date((T0 + 6 * H4) * 1000) }, fakeIo(set, { logs: [] }));
    expect(points).toHaveLength(15);
    expect(points[0]!.txHash).toBeNull();
  });

  it("a second read asks only for blocks after the cached ones", async () => {
    const set = recorded();
    const calls = { logs: [] as [bigint, bigint][] };
    const io = fakeIo(set, calls);
    const range = { from: new Date(T0 * 1000), to: new Date((T0 + 6 * H4) * 1000) };
    await readSyncMoves(TOKEN, range, io);
    await readSyncMoves(TOKEN, range, { ...io, blocks: async () => ({ from: 100n, to: 250n }) });
    expect(calls.logs).toEqual([
      [100n, 200n],
      [201n, 250n],
    ]);
  });
});

describe("defaultSyncMoves (ExitSources.syncMoves by default)", () => {
  it("returns non-null hashes, so a recorded log set gives basis measured", async () => {
    const set = recorded();
    const points = await defaultSyncMoves(fakeIo(set, { logs: [] }))(TOKEN, set.own);
    expect(points.length).toBeGreaterThan(0);
    expect(points.filter((p) => p.txHash === null)).toEqual([]);
    const move = typicalMovePct(points, set.own);
    expect(move).toMatchObject({ medianPct: 2, windows: 6 });
    expect(exitLines(move, 100)).toEqual({ takeProfitPct: 2, stopLossPct: 3, floorPct: 1.8, basis: "measured" });
  });
});
