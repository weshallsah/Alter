import type { VaultSwap } from "@alter/chain";
import { describe, expect, it } from "vitest";
import { overallMetrics, type MetricsDecision } from "./overall-metrics.js";

const SAUCE = "0.0.1183558";
// 2026-12-04 and 2026-12-05 (UTC), as consensus timestamps.
const DEC4 = String(Date.parse("2026-12-04T22:00:00Z") / 1000);
const DEC5 = String(Date.parse("2026-12-05T10:00:00Z") / 1000);
const swap = (ts: string, hbar: number, sauce: number, byOwner = false): VaultSwap => ({
  timestamp: `${ts}.000000001`,
  caller: "0x1",
  tokenOut: SAUCE,
  amountIn: BigInt(hbar * 1e8),
  amountOut: BigInt(Math.round(sauce * 1e6)),
  byOwner,
});
const d = (over: Partial<MetricsDecision>): MetricsDecision => ({
  event: "evaluated",
  verdict: "allow",
  failedCheck: null,
  txId: "x",
  txStatus: "SUCCESS",
  createdAt: new Date("2026-12-05T10:00:00Z"),
  ...over,
});

const metrics = () =>
  overallMetrics({
    swaps: [swap(DEC4, 1, 50), swap(DEC5, 0.5, 28), swap(DEC5, 3, 168, true)],
    limits: [{ timestamp: `${Number(DEC4) - 3600}.0`, perTradeLimit: 200_000_000n, dailyCap: 1_000_000_000n }],
    decisions: [
      d({}),
      d({ verdict: "ask", txId: null, txStatus: null }),
      d({ event: "approved", verdict: "ask" }),
      d({ verdict: "ask", txId: null, txStatus: null }),
      d({ event: "rejected", verdict: "ask" }),
      d({ verdict: "refuse", failedCheck: "daily_cap", txId: null, txStatus: null }),
      d({ verdict: "refuse", failedCheck: "daily_cap", txId: null, txStatus: null }),
      d({ txStatus: "CONTRACT_REVERT_EXECUTED" }),
    ],
    pendingAsks: 1,
    tokens: new Map([[SAUCE, { symbol: "SAUCE", decimals: 6, poolPriceHbar: 0.018, holding: 500 }]]),
  });

describe("overallMetrics", () => {
  it("counts trades and HBAR spent from the vault's Swapped events", () => {
    const m = metrics();
    expect(m.trades).toEqual({ total: 3, byAgent: 2, ownerSigned: 1 });
    expect(m.hbarSpent).toBe(4.5);
  });

  it("gives the average buy price next to the current pool price, and values holdings at that price", () => {
    const [t] = metrics().tokens;
    expect(t).toMatchObject({ symbol: "SAUCE", trades: 3, hbarSpent: 4.5, acquired: 246, currentPoolPriceHbar: 0.018, holding: 500 });
    expect(t!.averageBuyPriceHbar).toBeCloseTo(4.5 / 246, 10);
    expect(t!.valueAtCurrentPoolPriceHbar).toBeCloseTo(9, 10);
  });

  it("sums only agent swaps per UTC day against the cap in force", () => {
    expect(metrics().capByDay).toEqual([
      { day: "2026-12-04", agentSpentHbar: 1, capHbar: 10 },
      { day: "2026-12-05", agentSpentHbar: 0.5, capHbar: 10 },
    ]);
  });

  it("counts asks and refusals by reason, including on-chain rejections", () => {
    const m = metrics();
    expect(m.asks).toEqual({ asked: 2, approved: 1, rejected: 1, pending: 1 });
    expect(m.refusals).toEqual([
      { reason: "daily_cap", count: 2 },
      { reason: "onchain_rejected", count: 1 },
    ]);
  });

  it("leaves out decisions made before this vault existed", () => {
    const m = overallMetrics({
      swaps: [],
      limits: [],
      decisions: [d({ event: "approved", verdict: "ask", createdAt: new Date("2026-12-01T00:00:00Z") }), d({ event: "approved", verdict: "ask" })],
      pendingAsks: 0,
      tokens: new Map(),
      vaultSince: DEC4,
    });
    expect(m.asks.approved).toBe(1);
    expect(m.since).toBe("2026-12-04T22:00:00.000Z");
  });

  it("is empty, not invented, with no swaps or decisions", () => {
    const m = overallMetrics({ swaps: [], limits: [], decisions: [], pendingAsks: 0, tokens: new Map() });
    expect(m).toMatchObject({ trades: { total: 0 }, hbarSpent: 0, tokens: [], capByDay: [], refusals: [], firstTradeAt: null });
  });
});
