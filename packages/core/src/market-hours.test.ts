import { describe, expect, it } from "vitest";
import { humanNy, isUsMarketHoliday, isUsMarketOpen, nyDate, parseDemoTokens, realTickerOf, sessionOf, watchStocks, WATCH_TICKERS, COMPANY_NAMES } from "./market-hours.js";

// Acceptance tests, docs/watch/contract.md §12 (market-hours), green at stage 4.

describe("realTickerOf", () => {
  it("strips the leading t, trims and upper-cases", () => {
    expect(realTickerOf("tTSLA")).toBe("TSLA");
    expect(realTickerOf(" tAAPL ")).toBe("AAPL");
    expect(realTickerOf("NVDA")).toBe("NVDA");
    // Every Watch ticker maps to itself and has a company name.
    for (const t of WATCH_TICKERS) expect(realTickerOf(`t${t}`)).toBe(t);
    expect([...WATCH_TICKERS]).toEqual(["TSLA", "AAPL", "NVDA"]);
    expect(COMPANY_NAMES).toEqual({ TSLA: "Tesla", AAPL: "Apple", NVDA: "Nvidia" });
  });
});

/**
 * Generated once (2026-12-13) by running isUsMarketOpen and humanNy from packages/chain/src/reference-price.ts
 * on these 24 instants. The copy in core must give the same answers.
 */
const PARITY: { iso: string; open: boolean; humanNy: string }[] = [
  { iso: "2026-12-11T15:00:00Z", open: true, humanNy: "Fri 11 Dec 2026, 10:00 ET" }, // weekday open
  { iso: "2026-06-15T13:29:00Z", open: false, humanNy: "Mon 15 Jun 2026, 09:29 ET" }, // EDT
  { iso: "2026-06-15T13:30:00Z", open: true, humanNy: "Mon 15 Jun 2026, 09:30 ET" },
  { iso: "2026-06-15T19:59:00Z", open: true, humanNy: "Mon 15 Jun 2026, 15:59 ET" },
  { iso: "2026-06-15T20:00:00Z", open: false, humanNy: "Mon 15 Jun 2026, 16:00 ET" },
  { iso: "2026-12-14T14:29:00Z", open: false, humanNy: "Mon 14 Dec 2026, 09:29 ET" }, // EST
  { iso: "2026-12-14T14:30:00Z", open: true, humanNy: "Mon 14 Dec 2026, 09:30 ET" },
  { iso: "2026-12-14T20:59:00Z", open: true, humanNy: "Mon 14 Dec 2026, 15:59 ET" },
  { iso: "2026-12-14T21:00:00Z", open: false, humanNy: "Mon 14 Dec 2026, 16:00 ET" },
  { iso: "2026-03-08T15:00:00Z", open: false, humanNy: "Sun 8 Mar 2026, 11:00 ET" }, // spring DST switch day
  { iso: "2026-03-09T13:29:00Z", open: false, humanNy: "Mon 9 Mar 2026, 09:29 ET" },
  { iso: "2026-03-09T13:30:00Z", open: true, humanNy: "Mon 9 Mar 2026, 09:30 ET" },
  { iso: "2026-11-01T15:00:00Z", open: false, humanNy: "Sun 1 Nov 2026, 10:00 ET" }, // fall DST switch day
  { iso: "2026-11-02T13:30:00Z", open: false, humanNy: "Mon 2 Nov 2026, 08:30 ET" },
  { iso: "2026-11-02T14:30:00Z", open: true, humanNy: "Mon 2 Nov 2026, 09:30 ET" },
  { iso: "2026-04-03T15:00:00Z", open: false, humanNy: "Fri 3 Apr 2026, 11:00 ET" }, // Good Friday 2026
  { iso: "2026-11-26T16:00:00Z", open: false, humanNy: "Thu 26 Nov 2026, 11:00 ET" }, // Thanksgiving 2026
  { iso: "2026-11-27T19:00:00Z", open: true, humanNy: "Fri 27 Nov 2026, 14:00 ET" }, // early close not modelled
  { iso: "2026-11-27T20:59:00Z", open: true, humanNy: "Fri 27 Nov 2026, 15:59 ET" },
  { iso: "2027-01-01T15:00:00Z", open: false, humanNy: "Fri 1 Jan 2027, 10:00 ET" }, // New Year's Day 2027
  { iso: "2027-12-31T15:00:00Z", open: true, humanNy: "Fri 31 Dec 2027, 10:00 ET" }, // Saturday New Year: Friday not observed
  { iso: "2028-01-01T15:00:00Z", open: false, humanNy: "Sat 1 Jan 2028, 10:00 ET" },
  { iso: "2026-12-12T15:00:00Z", open: false, humanNy: "Sat 12 Dec 2026, 10:00 ET" }, // Saturday
  { iso: "2026-12-25T15:00:00Z", open: false, humanNy: "Fri 25 Dec 2026, 10:00 ET" }, // Christmas 2026
];

describe("market hours: parity with packages/chain (24 instants)", () => {
  for (const row of PARITY) {
    it(`${row.iso} → ${row.open ? "open" : "closed"}, "${row.humanNy}"`, () => {
      expect(isUsMarketOpen(new Date(row.iso))).toBe(row.open);
      expect(humanNy(new Date(row.iso))).toBe(row.humanNy);
    });
  }
  it("isUsMarketHoliday matches the chain function", () => {
    // [year, month, day, holiday] from the chain function on 2026-12-13.
    const table: [number, number, number, boolean][] = [
      [2026, 4, 3, true],
      [2026, 11, 26, true],
      [2026, 11, 27, false],
      [2027, 1, 1, true],
      [2027, 12, 31, false],
      [2026, 12, 25, true],
      [2026, 7, 3, true],
      [2026, 6, 19, true],
    ];
    for (const [y, m, d, want] of table) expect(isUsMarketHoliday(y, m, d), `${y}-${m}-${d}`).toBe(want);
  });
});

describe("nyDate", () => {
  it("gives the New York calendar date across midnight UTC", () => {
    expect(nyDate(new Date("2026-12-14T03:00:00Z"))).toBe("2026-12-13"); // 22:00 EST the day before
    expect(nyDate(new Date("2026-12-14T05:00:00Z"))).toBe("2026-12-14"); // 00:00 EST
    expect(nyDate(new Date("2026-06-16T03:59:00Z"))).toBe("2026-06-15"); // 23:59 EDT
    expect(nyDate(new Date("2026-06-16T04:00:00Z"))).toBe("2026-06-16"); // 00:00 EDT
  });
});

describe("sessionOf", () => {
  it("Monday 09:40 New York: 10 minutes since the open, last close Friday 16:00", () => {
    const s = sessionOf(new Date("2026-12-14T14:40:00Z"));
    expect(s.day).toBe("2026-12-14");
    expect(s.open).toBe(true);
    expect(s.openAt?.toISOString()).toBe("2026-12-14T14:30:00.000Z");
    expect(s.minutesSinceOpen).toBe(10);
    expect(s.lastCloseAt.toISOString()).toBe("2026-12-11T21:00:00.000Z");
  });
  it("Saturday: closed, no open today, last close Friday 16:00", () => {
    const s = sessionOf(new Date("2026-12-12T15:00:00Z"));
    expect(s.day).toBe("2026-12-12");
    expect(s.open).toBe(false);
    expect(s.openAt).toBeNull();
    expect(s.minutesSinceOpen).toBeNull();
    expect(s.lastCloseAt.toISOString()).toBe("2026-12-11T21:00:00.000Z");
  });
  it("after Monday's close: last close is Monday 16:00, minutesSinceOpen null", () => {
    const s = sessionOf(new Date("2026-12-14T21:30:00Z"));
    expect(s.open).toBe(false);
    expect(s.openAt?.toISOString()).toBe("2026-12-14T14:30:00.000Z");
    expect(s.minutesSinceOpen).toBeNull();
    expect(s.lastCloseAt.toISOString()).toBe("2026-12-14T21:00:00.000Z");
  });
  it("Thanksgiving 2026: not a trading day, last close Wednesday 16:00", () => {
    const s = sessionOf(new Date("2026-11-26T16:00:00Z"));
    expect(s.open).toBe(false);
    expect(s.openAt).toBeNull();
    expect(s.lastCloseAt.toISOString()).toBe("2026-11-25T21:00:00.000Z");
  });
  it("EDT: Monday 2026-06-15 10:00 New York opened at 13:30Z", () => {
    const s = sessionOf(new Date("2026-06-15T14:00:00Z"));
    expect(s.openAt?.toISOString()).toBe("2026-06-15T13:30:00.000Z");
    expect(s.minutesSinceOpen).toBe(30);
    expect(s.lastCloseAt.toISOString()).toBe("2026-06-12T20:00:00.000Z");
  });
});

describe("parseDemoTokens and watchStocks (the worker's and follower's copy of deployed.json)", () => {
  const A = "0x" + "A".repeat(40);
  const text = JSON.stringify({
    chainId: 84532,
    tokens: [
      { symbol: "tAAPL", name: "Test AAPL", address: A },
      { symbol: "tNVDA", address: "0x" + "b".repeat(40) },
      { symbol: "tMSFT", name: "Test MSFT", address: "0x" + "c".repeat(40) },
      { symbol: "tBAD", name: "bad address", address: "0x123" },
      { name: "no symbol", address: "0x" + "d".repeat(40) },
    ],
  });
  it("keeps entries with a string symbol and a 0x address, lowercases the address, names default to the symbol", () => {
    expect(parseDemoTokens(text)).toEqual([
      { symbol: "tAAPL", name: "Test AAPL", address: A.toLowerCase() },
      { symbol: "tNVDA", name: "tNVDA", address: "0x" + "b".repeat(40) },
      { symbol: "tMSFT", name: "Test MSFT", address: "0x" + "c".repeat(40) },
    ]);
  });
  it("text that is not JSON, or has no tokens, gives []", () => {
    expect(parseDemoTokens("not json")).toEqual([]);
    expect(parseDemoTokens("{}")).toEqual([]);
  });
  it("watchStocks keeps the tokens whose real ticker is watched, with that ticker", () => {
    expect(watchStocks(parseDemoTokens(text))).toEqual([
      { symbol: "tAAPL", name: "Test AAPL", address: A.toLowerCase(), ticker: "AAPL" },
      { symbol: "tNVDA", name: "tNVDA", address: "0x" + "b".repeat(40), ticker: "NVDA" },
    ]);
  });
});
