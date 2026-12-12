// Acceptance tests, docs/exits/contract.md §9 stage 4 (exit-lots): §2.7 openLots, §2.8 usualSellPct, §2.2 fifoTake.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { S_FIFO, S_OVERSELL, S_PLAN_EVENTS, S_SHARE, S_SHARE_4, S_SHARE_WD, S_WD, sold, swapped, T, T_UPPER } from "./__fixtures__/exits/synthetic.js";
import { exitEventsFromRows, fifoTake, openLots, usualSellPct, type ExitVaultEvent } from "./exits.js";

const F = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./__fixtures__/exits/${name}`, import.meta.url)), "utf8"));
type Sym = "tAAPL" | "tNVDA" | "tTSLA";
interface Expected {
  heldRaw: string;
  remainingCostWei: string;
  avgCostWeiPerWhole: string;
  avgCostEth: string;
  knownLotsUnits: string;
  balanceRaw: string;
  openLots: { block: number; units: string; costWei: string }[];
}
interface Row { blockNumber: number; logIndex: number; txHash: string; kind: string; args: Record<string, unknown> & { tokenOut?: string } }
const balances: { tokens: Record<Sym, string> } = F("balances.json");
const expected: Record<Sym, Expected> = F("expected.json").expected;
const tokens: { tokens: Record<Sym, { address: string; decimals: number }> } = F("tokens.json");
const rows: Row[] = F("vault-1dcb-events.json");
const SYMS: Sym[] = ["tAAPL", "tTSLA", "tNVDA"];
const real = () => exitEventsFromRows(rows);
const addr = (s: Sym) => tokens.tokens[s].address;
const unitsCost = (lots: { units: bigint; costWei: bigint }[]) => lots.map((l) => ({ units: String(l.units), costWei: String(l.costWei) }));

describe("exitEventsFromRows", () => {
  it("reads the 67 stored rows: 48 swapped, 16 sold, 3 allowed", () => {
    const ev = real();
    expect(ev).toHaveLength(67);
    expect(ev.filter((e) => e.kind === "swapped")).toHaveLength(48);
    expect(ev.filter((e) => e.kind === "sold")).toHaveLength(16);
    const first = ev.find((e) => e.kind === "swapped")!;
    expect(typeof first.blockNumber).toBe("bigint");
    expect(first).toMatchObject({ blockNumber: 70847548n, logIndex: 5, amountIn: 100000000000000n, amountOut: 36420n });
  });
});

describe("openLots on the real vault", () => {
  for (const sym of SYMS) {
    it(`${sym} lots, held, cost and avg match expected.json`, () => {
      const e = expected[sym];
      const balance = BigInt(balances.tokens[sym]);
      const r = openLots(real(), addr(sym), { decimals: 8, balance });
      expect(unitsCost(r.lots)).toEqual(e.openLots.map((l) => ({ units: l.units, costWei: l.costWei })));
      expect(r.fifoUnits).toBe(BigInt(e.heldRaw));
      expect(r.heldUnits).toBe(BigInt(e.balanceRaw));
      expect(r.knownUnits).toBe(BigInt(e.knownLotsUnits));
      expect(r.unknownCostUnits).toBe(0n);
      expect(r.missingUnits).toBe(0n);
      expect(r.remainingCostWei).toBe(BigInt(e.remainingCostWei));
      expect(r.avgCostWeiPerWhole).toBe(BigInt(e.avgCostWeiPerWhole));
      expect(r.avgCostEth).toBeCloseTo(Number(e.avgCostEth), 12);
      expect(r.status).toBe("ok");
      // lastBuy: the newest swapped of this token, worked from the rows here.
      const buys = rows.filter(
        (x) => x.kind === "swapped" && x.args.tokenOut?.toLowerCase() === addr(sym),
      );
      const last = buys[buys.length - 1]!;
      expect(r.lastBuy).toEqual({ block: String(last.blockNumber), logIndex: last.logIndex });
    });
  }

  it("with no balance given, held is the FIFO total", () => {
    const r = openLots(real(), addr("tAAPL"), { decimals: 8 });
    expect(r.heldUnits).toBe(1152231n);
    expect(r.status).toBe("ok");
  });
});

describe("openLots on synthetic events", () => {
  it("S-FIFO: part-used lot keeps floor cost", () => {
    const r = openLots(S_FIFO, T, { decimals: 0 });
    expect(unitsCost(r.lots)).toEqual([
      { units: "1", costWei: "4" },
      { units: "2", costWei: "7" },
    ]);
    expect(r.fifoUnits).toBe(3n);
    expect(r.remainingCostWei).toBe(11n);
    expect(r.avgCostWeiPerWhole).toBe(3n);
    expect(r.avgCostEth).toBe(3e-18);
  });

  it("input order and duplicates don't change the result", () => {
    const base = openLots(S_FIFO, T, { decimals: 0 });
    const shuffled = [S_FIFO[2]!, S_FIFO[0]!, S_FIFO[1]!, S_FIFO[2]!, S_FIFO[0]!];
    expect(openLots(shuffled, T, { decimals: 0 })).toEqual(base);
  });

  it("S-WD: a withdrawal removes lots FIFO with no proceeds", () => {
    const r = openLots(S_WD, T, { decimals: 0 });
    expect(unitsCost(r.lots)).toEqual([{ units: "2", costWei: "7" }]);
    expect(r.fifoUnits).toBe(2n);
    expect(r.remainingCostWei).toBe(7n);
    expect(r.avgCostWeiPerWhole).toBe(3n);
  });

  it("S-WD: balance 2 is ok", () => {
    const r = openLots(S_WD, T, { decimals: 0, balance: 2n });
    expect(r).toMatchObject({ heldUnits: 2n, knownUnits: 2n, unknownCostUnits: 0n, missingUnits: 0n, status: "ok" });
  });

  it("S-WD: balance 3 gives 1 unknown-cost unit, status ok", () => {
    const r = openLots(S_WD, T, { decimals: 0, balance: 3n });
    expect(r).toMatchObject({ heldUnits: 3n, knownUnits: 2n, unknownCostUnits: 1n, missingUnits: 0n, status: "ok" });
  });

  it("balance 5 gives unknown_cost", () => {
    const r = openLots(S_WD, T, { decimals: 0, balance: 5n });
    expect(r).toMatchObject({ heldUnits: 5n, knownUnits: 2n, unknownCostUnits: 3n, status: "unknown_cost" });
  });

  it("balance 1 gives missing_units", () => {
    const r = openLots(S_WD, T, { decimals: 0, balance: 1n });
    expect(r).toMatchObject({ heldUnits: 1n, knownUnits: 1n, missingUnits: 1n, unknownCostUnits: 0n, status: "missing_units" });
  });

  it("S-OVERSELL: units sold beyond the lots do nothing", () => {
    const r = openLots(S_OVERSELL, T, { decimals: 0 });
    expect(r.lots).toEqual([]);
    expect(r.fifoUnits).toBe(0n);
    expect(r.remainingCostWei).toBe(0n);
    expect(r.avgCostWeiPerWhole).toBeNull();
    expect(r.avgCostEth).toBeNull();
    expect(openLots(S_OVERSELL, T, { decimals: 0, balance: 1n })).toMatchObject({ unknownCostUnits: 1n, knownUnits: 0n, status: "unknown_cost" });
  });

  it("balance 0 gives none", () => {
    expect(openLots(S_OVERSELL, T, { decimals: 0, balance: 0n }).status).toBe("none");
    expect(openLots(S_PLAN_EVENTS, T, { decimals: 0, balance: 0n }).status).toBe("none");
  });

  it("addresses match case-insensitively", () => {
    const upper: ExitVaultEvent[] = [swapped(1, 0, 10n, 3n, T_UPPER), swapped(2, 0, 7n, 2n, T), sold(3, 0, 2n, 9n, T_UPPER)];
    expect(openLots(upper, T, { decimals: 0 }).fifoUnits).toBe(3n);
    expect(openLots(S_FIFO, T_UPPER, { decimals: 0 }).fifoUnits).toBe(3n);
    // Another token's events never count.
    const other = "0x00000000000000000000000000000000000000bb";
    expect(openLots([...S_FIFO, swapped(9, 0, 5n, 5n, other)], T, { decimals: 0 }).fifoUnits).toBe(3n);
  });
});

describe("usualSellPct", () => {
  it("usualSellPct tAAPL {25, 6}, tNVDA {25, 7}, tTSLA {25, 3}", () => {
    expect(usualSellPct(real(), addr("tAAPL"))).toEqual({ pct: 25, sells: 6 });
    expect(usualSellPct(real(), addr("tNVDA"))).toEqual({ pct: 25, sells: 7 });
    expect(usualSellPct(real(), addr("tTSLA"))).toEqual({ pct: 25, sells: 3 });
  });

  it("usualSellPct S-SHARE is the median 20, not the mean or the first", () => {
    // Shares 10, 50, 20: mean 26.7, first 10.
    expect(usualSellPct(S_SHARE, T)).toEqual({ pct: 20, sells: 3 });
  });

  it("even count takes the mean of the middle two (30)", () => {
    expect(usualSellPct(S_SHARE_4, T)).toEqual({ pct: 30, sells: 2 });
  });

  it("a sell larger than the holding is left out", () => {
    // S-SHARE's last sell (1000 of 400 held) is not counted: 3 sells, not 4.
    expect(usualSellPct(S_SHARE, T)!.sells).toBe(3);
  });

  it("S-SHARE-WD counts the withdrawal in the running holding", () => {
    expect(usualSellPct(S_SHARE_WD, T)).toEqual({ pct: 20, sells: 1 });
  });

  it("no sells gives null", () => {
    expect(usualSellPct(S_PLAN_EVENTS, T)).toBeNull();
    expect(usualSellPct([], T)).toBeNull();
  });
});

describe("fifoTake", () => {
  it("fifoTake matches the old takeProfitPct loop", () => {
    const lots = [
      { qty: 3, price: 2 },
      { qty: 2, price: 5 },
    ];
    expect(fifoTake(lots, 4)).toEqual({ qty: 4, cost: 11 });
    expect(lots).toEqual([{ qty: 1, price: 5 }]);
    // More than the lots hold: takes what is there.
    expect(fifoTake(lots, 10)).toEqual({ qty: 1, cost: 5 });
    expect(lots).toEqual([]);
    expect(fifoTake(lots, 1)).toEqual({ qty: 0, cost: 0 });
  });
});
