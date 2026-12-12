import { describe, expect, it } from "vitest";
import {
  buysOverPeriod,
  durationParts,
  durationWords,
  editFormOf,
  habitsHeading,
  habitsPath,
  isAccountId,
  parseEdit,
  periodWords,
  replayBar,
  replaySummary,
  replayTimeline,
  tradeSpan,
} from "./habits";

const draft = {
  conditions: { priceChangePct: -1.2, windowMin: 5, minMinutesSinceLastTrade: 30, maxExposurePct: 100 },
  action: { tokenOut: "0x0000000000000000000000000000000000120f46", sizeAmount: 2 },
};

describe("habits helpers", () => {
  it("builds the heading", () => {
    expect(habitsHeading(1, 20)).toBe("1 habit found");
    expect(habitsHeading(3, 80)).toBe("3 habits found");
    expect(habitsHeading(0, 14)).toBe("0 habits found in 14 trades");
    expect(habitsHeading(0, 1)).toBe("0 habits found in 1 trade");
  });

  it("builds the replay line from counts only", () => {
    const line = replaySummary({ fired: 18, coincided: 15, extra: 3, missed: 2, toleranceMin: 5 });
    expect(line).toBe(
      "Replayed over the same period: would have fired 18 times; 15 were followed by one of your real trades within 5 min, 3 extra, 2 of your trades missed.",
    );
    expect(replaySummary({ fired: 1, coincided: 0, extra: 1, missed: 4, toleranceMin: 2 })).toContain("would have fired 1 time;");
    expect(line).not.toMatch(/profit|loss|gain|return/i);
  });

  it("checks account addresses", () => {
    expect(isAccountId("0x00000000000000000000000000000000000004d2")).toBe(true);
    expect(isAccountId(" 0x00000000000000000000000000000000000004d2 ")).toBe(true);
    expect(isAccountId("0x")).toBe(false);
    expect(isAccountId("1234")).toBe(false);
    expect(isAccountId("0x00000000000000000000000000000000000004dz")).toBe(false);
    expect(isAccountId("0x00000000000000000000000000000000000004d")).toBe(false);
  });

  it("builds the request path", () => {
    expect(habitsPath(null)).toBe("/habits");
    expect(habitsPath({ account: " 0x0000000000000000000000000000000000000063 " })).toBe("/habits?account=0x0000000000000000000000000000000000000063");
  });

  it("sends nothing when the owner changed nothing", () => {
    expect(parseEdit(editFormOf(draft), draft)).toEqual({ ok: true, edit: {} });
  });

  it("sends only the changed numbers", () => {
    const form = { ...editFormOf(draft), priceChangePct: "-2", sizeAmount: "1.5" };
    expect(parseEdit(form, draft)).toEqual({ ok: true, edit: { priceChangePct: -2, sizeAmount: 1.5 } });
  });

  it("refuses numbers the card cannot hold", () => {
    const base = editFormOf(draft);
    const bad = (patch: Partial<typeof base>) => parseEdit({ ...base, ...patch }, draft).ok;
    expect(bad({ priceChangePct: "1" })).toBe(false);
    expect(bad({ priceChangePct: "0" })).toBe(false);
    expect(bad({ priceChangePct: "" })).toBe(false);
    expect(bad({ windowMin: "2.5" })).toBe(false);
    expect(bad({ windowMin: "1441" })).toBe(false);
    expect(bad({ minMinutesSinceLastTrade: "-1" })).toBe(false);
    expect(bad({ maxExposurePct: "101" })).toBe(false);
    expect(bad({ sizeAmount: "0" })).toBe(false);
    expect(bad({ sizeAmount: "abc" })).toBe(false);
  });
});

describe("replayTimeline", () => {
  const buy = (txId: string, ts: string) => ({ ts, tokenIn: "ETH", tokenOut: "0x0000000000000000000000000000000000000001", amountIn: 1, amountOut: 50, txId, url: "u", seeded: false });
  it("pairs fires with the buys they matched and keeps the rest on their own rows, oldest first", () => {
    const rows = replayTimeline(
      [
        { at: "2026-12-01T10:00:00.000Z", matchedTxId: "a" },
        { at: "2026-12-01T10:10:00.000Z" },
      ],
      [buy("a", "2026-12-01T10:00:08.000Z"), buy("b", "2026-12-01T10:05:00.000Z")],
    );
    expect(rows.map((r) => r.kind)).toEqual(["both", "you only", "card only"]);
    expect(rows[0]!.buy?.txId).toBe("a");
    expect(rows[1]!.fireAt).toBeNull();
    expect(rows[2]!.buy).toBeNull();
  });
  it("keeps a matched fire as 'both' when the matched buy is not in the list", () => {
    const rows = replayTimeline([{ at: "2026-12-01T10:00:00.000Z", matchedTxId: "gone" }], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe("both");
    expect(rows[0]!.buy).toBeNull();
  });
  it("is empty when nothing happened", () => {
    expect(replayTimeline([], [])).toEqual([]);
  });
});

describe("duration and period wording", () => {
  it("picks minutes, hours or days", () => {
    expect(durationWords(0)).toBe("0 minutes");
    expect(durationWords(1)).toBe("1 minute");
    expect(durationWords(1.5)).toBe("1.5 minutes");
    expect(durationWords(21.4)).toBe("21 minutes");
    expect(durationWords(119)).toBe("119 minutes");
    expect(durationWords(120)).toBe("2 hours");
    expect(durationWords(210)).toBe("3.5 hours");
    expect(durationWords(2879)).toBe("48 hours");
    expect(durationWords(2880)).toBe("2 days");
    expect(durationWords(23 * 1440)).toBe("23 days");
    expect(durationWords(Number.NaN)).toBe("0 minutes");
    expect(durationParts(60)).toEqual({ value: 60, unit: "minutes" });
  });

  it("words the buys that fit without '0 days'", () => {
    expect(buysOverPeriod(13, 0.0146)).toBe("13 buys over 21 minutes");
    expect(buysOverPeriod(1, 0.25)).toBe("1 buy over 6 hours");
    expect(buysOverPeriod(8, 21)).toBe("8 buys over 21 days");
  });

  it("finds the first and last trade", () => {
    expect(tradeSpan([])).toBeNull();
    expect(tradeSpan([{ ts: "2026-12-04T21:40:00.000Z" }, { ts: "2026-12-04T21:34:00.000Z" }, { ts: "2026-12-04T21:57:00.000Z" }])).toEqual({
      from: "2026-12-04T21:34:00.000Z",
      to: "2026-12-04T21:57:00.000Z",
    });
  });

  it("words a period within one day and across days", () => {
    expect(periodWords("2026-12-04T21:34:54.000Z", "2026-12-04T21:57:01.000Z", "UTC")).toBe("4 Dec 2026, 21:34 to 21:57 (22 minutes)");
    expect(periodWords("2026-04-12T08:00:00.000Z", "2026-05-05T08:00:00.000Z", "UTC")).toBe("12 Apr 2026 to 5 May 2026 (23 days)");
    expect(periodWords("2026-12-04T21:34:10.000Z", "2026-12-04T21:34:40.000Z", "UTC")).toBe("4 Dec 2026, 21:34");
  });
});

describe("replayBar", () => {
  it("splits the owner's buys into matched and missed", () => {
    expect(replayBar({ coincided: 11, missed: 4 })).toEqual({
      total: 15,
      matchedPct: 73,
      missedPct: 27,
      label: "11 of your 15 buys matched, 4 missed.",
    });
    expect(replayBar({ coincided: 1, missed: 0 }).label).toBe("1 of your 1 buy matched, 0 missed.");
  });
  it("is empty when the owner made no buys", () => {
    expect(replayBar({ coincided: 0, missed: 0 })).toMatchObject({ total: 0, matchedPct: 0, missedPct: 0 });
  });
});
