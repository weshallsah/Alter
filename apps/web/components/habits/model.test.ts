import { describe, expect, it } from "vitest";
import type { FoundHabit } from "../../lib/types";
import recorded from "./fixtures/sauce-0.0.11722872.json";
import {
  axisTicks,
  buildChart,
  editedDraft,
  formOf,
  habitConfidence,
  isEdited,
  missReason,
  parseHabitForm,
  priceAt,
  rangeWords,
  replayPeriod,
  runReplay,
  sameReplay,
  type PricePoint,
} from "./model";

const found = recorded.habit as unknown as FoundHabit;
const prices = recorded.prices as PricePoint[];

describe("replay re-run in the browser", () => {
  it("equals the api's replay for the unedited card, count for count and fire for fire", () => {
    const mine = runReplay(found, prices, null);
    expect(mine).not.toBeNull();
    expect(sameReplay(mine, found.replay)).toBe(true);
    expect({ fired: mine!.fired, coincided: mine!.coincided, extra: mine!.extra, missed: mine!.missed }).toEqual({ fired: 16, coincided: 16, extra: 0, missed: 4 });
  });

  it("uses the api's period: one window before the first buy to two minutes after the last", () => {
    expect(replayPeriod(found)).toEqual({ from: "2026-12-04T21:33:54.433Z", to: "2026-12-04T22:04:57.697Z" });
  });

  it("re-runs with edited numbers; a shallower trigger and no wait fires more often", () => {
    const edit = { priceChangePct: -0.25, sizeAmount: 1, minMinutesSinceLastTrade: 0 };
    const edited = runReplay(found, prices, edit)!;
    expect(edited.fired).toBeGreaterThan(found.replay!.fired);
    expect(edited.coincided + edited.missed).toBe(edited.realTrades);
    expect(sameReplay(edited, found.replay)).toBe(false);
  });

  it("has no replay without at least two prices", () => {
    expect(runReplay(found, prices.slice(0, 1), null)).toBeNull();
  });
});

describe("chart", () => {
  const replay = found.replay!;
  const chart = buildChart(prices, replayPeriod(found)!, found.buys, replay, 600, 168)!;

  it("places every buy and every fire, in time order", () => {
    expect(chart.marks.filter((m) => m.kind === "buy")).toHaveLength(replay.realTrades);
    expect(chart.marks.filter((m) => m.kind === "fire")).toHaveLength(replay.fired);
    const ts = chart.marks.map((m) => m.t);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    expect(chart.path.startsWith("M0 ")).toBe(true);
  });

  it("puts each mark at the step price of its moment", () => {
    const sorted = [...prices].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    for (const m of chart.marks) expect(m.price).toBe(priceAt(sorted, Date.parse(m.at)));
  });

  it("reads the step price at a moment", () => {
    const sorted = [...prices].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    expect(priceAt(sorted, Date.parse(sorted[3]!.at))).toBe(sorted[3]!.price);
    expect(priceAt(sorted, Date.parse(sorted[3]!.at) + 1)).toBe(sorted[3]!.price);
    expect(priceAt(sorted, 0)).toBe(sorted[0]!.price);
  });
});

describe("edit form", () => {
  it("starts from the draft and round-trips without an edit", () => {
    const form = formOf(found.draft);
    expect(form).toEqual({ side: "buy", trigger: "0.4", size: "1", wait: "1" });
    const parsed = parseHabitForm(form);
    expect(parsed.ok && isEdited(found.draft, parsed.edit)).toBe(false);
  });

  it("names the first problem in plain words", () => {
    expect(parseHabitForm({ side: "buy", trigger: "", size: "1", wait: "1" })).toEqual({ ok: false, error: "The dip must be a percent above 0, like 0.5." });
    expect(parseHabitForm({ side: "buy", trigger: "60", size: "1", wait: "1" })).toMatchObject({ ok: false });
    expect(parseHabitForm({ side: "buy", trigger: "0.5", size: "0", wait: "1" })).toEqual({ ok: false, error: "The size must be an amount of HBAR above 0." });
    expect(parseHabitForm({ side: "buy", trigger: "0.5", size: "1", wait: "1.5" })).toEqual({ ok: false, error: "The wait must be whole minutes, 0 or more." });
  });

  it("reads a sell card's form: a rise, and a share of the holding from 1 to 100", () => {
    expect(parseHabitForm({ side: "sell", trigger: "1.2", size: "30", wait: "10" })).toEqual({
      ok: true,
      edit: { priceChangePct: 1.2, sizeAmount: 30, minMinutesSinceLastTrade: 10 },
    });
    expect(parseHabitForm({ side: "sell", trigger: "", size: "30", wait: "10" })).toEqual({ ok: false, error: "The rise must be a percent above 0, like 0.5." });
    expect(parseHabitForm({ side: "sell", trigger: "1", size: "120", wait: "10" })).toEqual({
      ok: false,
      error: "The share to sell must be a percent of the holding from 1 to 100.",
    });
    const sellDraft = { ...found.draft, action: { side: "sell" as const, tokenOut: found.draft.action.tokenOut, sellPct: 25 } };
    const d = editedDraft(sellDraft, { priceChangePct: 1.2, sizeAmount: 30, minMinutesSinceLastTrade: 10 });
    expect(d.action).toEqual({ side: "sell", tokenOut: found.draft.action.tokenOut, sellPct: 30 });
  });

  it("applies an edit on top of the draft, keeping the window and exposure", () => {
    const parsed = parseHabitForm({ side: "buy", trigger: "0.8", size: "2", wait: "3" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const d = editedDraft(found.draft, parsed.edit);
    expect(d.conditions).toEqual({ ...found.draft.conditions, priceChangePct: -0.8, minMinutesSinceLastTrade: 3 });
    expect(d.action).toEqual({ ...found.draft.action, sizeAmount: 2 });
  });
});

describe("habit confidence", () => {
  const base = { evidence: [] as FoundHabit["evidence"] };
  it("reads the replay's match share first", () => {
    expect(habitConfidence(found)).toBe("High");
    expect(habitConfidence({ ...base, replay: { ...found.replay!, realTrades: 10, coincided: 5 } })).toBe("Medium");
    expect(habitConfidence({ ...base, replay: { ...found.replay!, realTrades: 10, coincided: 2 } })).toBe("Low");
  });
  it("falls back to the evidence count without a replay", () => {
    const ev = (n: number) => Array.from({ length: n }, () => found.evidence[0]!);
    expect(habitConfidence({ replay: null, evidence: ev(12) })).toBe("High");
    expect(habitConfidence({ replay: null, evidence: ev(6) })).toBe("Medium");
    expect(habitConfidence({ replay: null, evidence: ev(2) })).toBe("Low");
  });
});

describe("replay words", () => {
  it("spaces the axis ticks evenly from min to max", () => {
    expect(axisTicks(1, 4, 4)).toEqual([1, 2, 3, 4]);
  });

  it("writes one date for a same-day range and both across midnight", () => {
    expect(rangeWords("2026-12-05T10:31:00", "2026-12-05T10:55:00")).toBe("5 Dec · 10:31 to 10:55");
    expect(rangeWords("2026-12-04T23:50:00", "2026-12-05T00:10:00")).toBe("4 Dec 23:50 to 5 Dec 00:10");
  });

  it("blames the wait when missed buys came soon after a fire, and the dip otherwise", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 5, 20, min)).toISOString();
    const buys = [0, 2, 3, 20].map((m, i) => ({ ts: at(m), txId: `t${i}` }));
    const replay = { fires: [{ at: at(0), matchedTxId: "t0" }] };
    expect(missReason(replay, buys, 5)).toEqual({ cause: "wait", wait: 2, dip: 1 });
    expect(missReason(replay, buys, 1)).toEqual({ cause: "dip", wait: 0, dip: 3 });
    expect(missReason({ fires: [{ at: at(0), matchedTxId: "t0" }] }, buys.slice(0, 1), 5)).toBeNull();
  });
});
