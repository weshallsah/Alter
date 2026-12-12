import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Address } from "./env.js";
import * as mod from "./index.js";
import {
  classify,
  createReferencePriceReader,
  getReferencePrices,
  humanNy,
  isUsMarketHoliday,
  isUsMarketOpen,
  type FeedSources,
  type ReferenceClient,
} from "./reference-price.js";

const FEED = "0x00000000000000000000000000000000000000f1" as Address;
const stock = (symbol: string, addr: string) => ({ contract_address: addr as Address, symbol, name: symbol, decimals: 8, multiplier: 1.0005 });
const sources = (over: Partial<FeedSources> = {}): FeedSources => ({
  listStocks: async () => [stock("AAPLc", "0xa"), stock("TSLAc", "0xb")],
  navFeeds: async () => new Map<string, Address>([["0xa", FEED]]),
  ...over,
});
const sec = (iso: string) => BigInt(Date.parse(iso) / 1000);
function client(o: { chain?: number; decimals?: number; description?: string; answer?: bigint; updatedAt?: bigint; fail?: boolean; paused?: boolean | "fail" | "shape" } = {}): ReferenceClient & { calls: string[]; regCalls: { address: unknown; args: unknown }[] } {
  const calls: string[] = [];
  const regCalls: { address: unknown; args: unknown }[] = [];
  return {
    calls,
    regCalls,
    getChainId: async () => o.chain ?? 8453,
    readContract: async ({ functionName, address, args }) => {
      calls.push(functionName);
      if (functionName === "getOracleParams") {
        regCalls.push({ address, args });
        if (o.paused === "fail") throw new Error("registry boom");
        if (o.paused === "shape") return 5n;
        return [1_000_500_389_301_980_219n, o.paused ?? false] as const;
      }
      if (o.fail) throw new Error("rpc boom");
      if (functionName === "decimals") return o.decimals ?? 8;
      if (functionName === "description") return o.description ?? "Coinbase AAPL";
      return [1n, o.answer ?? 34138073783n, 0n, o.updatedAt ?? sec("2026-12-11T19:35:47Z"), 1n];
    },
  };
}
const quiet = () => {};
const run = (c: ReferenceClient, now: string, s = sources()) => getReferencePrices({ client: c, sources: s, now: () => new Date(now), log: quiet, symbols: ["AAPL"] });

describe("market hours", () => {
  it("is open on a weekday between 09:30 and 16:00 New York time (EST and EDT)", () => {
    expect(isUsMarketOpen(new Date("2026-12-11T15:00:00Z"))).toBe(true); // Fri 10:00 EST
    expect(isUsMarketOpen(new Date("2026-07-08T15:00:00Z"))).toBe(true); // Wed 11:00 EDT
    expect(isUsMarketOpen(new Date("2026-12-11T14:29:00Z"))).toBe(false); // 09:29
    expect(isUsMarketOpen(new Date("2026-12-11T14:30:00Z"))).toBe(true); // 09:30
    expect(isUsMarketOpen(new Date("2026-12-11T20:59:00Z"))).toBe(true); // 15:59
    expect(isUsMarketOpen(new Date("2026-12-11T21:00:00Z"))).toBe(false); // 16:00
  });
  it("is closed overnight, at the weekend and on holidays", () => {
    expect(isUsMarketOpen(new Date("2026-12-12T15:00:00Z"))).toBe(false); // Saturday
    expect(isUsMarketOpen(new Date("2026-12-13T15:00:00Z"))).toBe(false); // Sunday
    expect(isUsMarketOpen(new Date("2026-12-11T03:00:00Z"))).toBe(false); // Thu 22:00 EST
    expect(isUsMarketOpen(new Date("2026-12-25T16:00:00Z"))).toBe(false); // Christmas, a Friday
    expect(isUsMarketOpen(new Date("2026-11-26T16:00:00Z"))).toBe(false); // Thanksgiving
  });
  it("knows the NYSE holidays", () => {
    expect(isUsMarketHoliday(2026, 4, 3)).toBe(true); // Good Friday 2026
    expect(isUsMarketHoliday(2026, 7, 3)).toBe(true); // July 4 is a Saturday: observed Friday
    expect(isUsMarketHoliday(2026, 1, 19)).toBe(true); // MLK
    expect(isUsMarketHoliday(2026, 5, 25)).toBe(true); // Memorial
    expect(isUsMarketHoliday(2026, 9, 7)).toBe(true); // Labor
    expect(isUsMarketHoliday(2026, 6, 19)).toBe(true); // Juneteenth (Friday)
    expect(isUsMarketHoliday(2026, 12, 10)).toBe(false);
  });
  it("writes the time in New York", () => {
    expect(humanNy(new Date("2026-12-11T19:35:47Z"))).toBe("Fri 11 Dec 2026, 14:35 ET");
  });
});

describe("getReferencePrices", () => {
  it("open market: price from the feed with its decimals", async () => {
    const [r] = await run(client({ answer: 34138073783n, updatedAt: sec("2026-12-11T19:35:47Z") }), "2026-12-11T19:40:00Z");
    expect(r).toMatchObject({ symbol: "AAPL", price: 341.38073783, state: "open", updatedAt: "2026-12-11T19:35:47Z" });
  });
  it("applies decimals as the feed states them, not a fixed 8", async () => {
    const [r] = await run(client({ decimals: 6, answer: 341_380_737n }), "2026-12-11T19:40:00Z");
    expect(r!.price).toBeCloseTo(341.380737, 6);
  });
  it("does not apply the API multiplier (feed is NAV per token)", async () => {
    const [r] = await run(client({ answer: 10_000_000_000n }), "2026-12-11T19:40:00Z");
    expect(r!.price).toBe(100);
  });
  it("closed overnight: keeps the price and says when the last close was", async () => {
    const [r] = await run(client(), "2026-12-12T03:00:00Z");
    expect(r).toMatchObject({ state: "closed", price: 341.38073783, updatedAt: "2026-12-11T19:35:47Z", text: "market closed, last close Fri 11 Dec 2026, 14:35 ET" });
  });
  it("closed at the weekend (under 4 days old)", async () => {
    const [r] = await run(client(), "2026-12-13T16:00:00Z");
    expect(r!.state).toBe("closed");
  });
  it("stale when the last update is older than 4 days, even when the market is open", async () => {
    const [r] = await run(client({ updatedAt: sec("2026-12-07T19:00:00Z") }), "2026-12-11T19:40:00Z");
    expect(r).toMatchObject({ state: "stale", price: 341.38073783 });
    expect(r!.text).toContain("stale");
  });
  it("just under 4 days is not stale", async () => {
    const [r] = await run(client({ updatedAt: sec("2026-12-08T19:41:00Z") }), "2026-12-12T19:40:00Z");
    expect(r!.state).toBe("closed");
  });
  it("unavailable: no feed in /nav-feeds, not listed, feed read fails, wrong feed, bad data, API down, wrong chain", async () => {
    const tsla = await getReferencePrices({ client: client(), sources: sources(), now: () => new Date("2026-12-11T19:40:00Z"), log: quiet, symbols: ["TSLA", "NVDA"] });
    expect(tsla.map((x) => x.state)).toEqual(["unavailable", "unavailable"]);
    expect(tsla.every((x) => x.price === null && x.updatedAt === null)).toBe(true);
    expect((await run(client({ fail: true }), "2026-12-11T19:40:00Z"))[0]!.state).toBe("unavailable");
    expect((await run(client({ description: "Coinbase TSLA" }), "2026-12-11T19:40:00Z"))[0]!.state).toBe("unavailable");
    expect((await run(client({ answer: 0n }), "2026-12-11T19:40:00Z"))[0]!.state).toBe("unavailable");
    expect((await run(client({ updatedAt: 0n }), "2026-12-11T19:40:00Z"))[0]!.state).toBe("unavailable");
    expect((await run(client(), "2026-12-11T19:40:00Z", sources({ navFeeds: async () => Promise.reject(new Error("down")) })))[0]!.state).toBe("unavailable");
  });
  it("refuses a client that is not on Base mainnet and reads nothing", async () => {
    const c = client({ chain: 84532 });
    const [r] = await run(c, "2026-12-11T19:40:00Z");
    expect(r!.state).toBe("unavailable");
    expect(c.calls).toEqual([]);
  });
  it("registry pause flag true: stale even with a fresh price in market hours, with the corporate-action text", async () => {
    const c = client({ paused: true });
    const [r] = await run(c, "2026-12-11T19:40:00Z");
    expect(r).toMatchObject({ state: "stale", paused: true, price: 341.38073783 });
    expect(r!.text).toContain("reference paused during a corporate action (registry flag)");
    expect(c.regCalls).toEqual([{ address: "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD", args: ["0xa"] }]);
  });
  it("registry pause flag false: the 4-day rule and market hours decide, no pause note", async () => {
    const [open] = await run(client({ paused: false }), "2026-12-11T19:40:00Z");
    expect(open).toMatchObject({ state: "open", paused: false });
    expect(open!.text).not.toContain("pause");
    expect((await run(client({ paused: false, updatedAt: sec("2026-12-07T19:00:00Z") }), "2026-12-11T19:40:00Z"))[0]).toMatchObject({ state: "stale", paused: false });
  });
  it("pause read fails or has an unexpected shape: paused null, falls back to the 4-day rule and says so", async () => {
    for (const paused of ["fail", "shape"] as const) {
      const [r] = await run(client({ paused }), "2026-12-12T03:00:00Z");
      expect(r).toMatchObject({ state: "closed", paused: null, price: 341.38073783 });
      expect(r!.text).toBe("market closed, last close Fri 11 Dec 2026, 14:35 ET; pause flag unavailable");
      const [old] = await run(client({ paused, updatedAt: sec("2026-12-07T19:00:00Z") }), "2026-12-11T19:40:00Z");
      expect(old).toMatchObject({ state: "stale", paused: null });
      expect(old!.text).toContain("pause flag unavailable");
    }
  });
  it("unavailable rows carry paused null", async () => {
    expect((await run(client({ fail: true }), "2026-12-11T19:40:00Z"))[0]).toMatchObject({ state: "unavailable", paused: null });
  });
  it("classify is pure", () => {
    expect(classify("X", 1, Date.parse("2026-12-11T19:35:47Z") / 1000, new Date("2026-12-11T19:40:00Z")).state).toBe("open");
  });
});

describe("cache", () => {
  it("serves the same answer for 60 s, then reads again, and shares one in-flight read", async () => {
    let t = Date.parse("2026-12-11T19:40:00Z");
    const c = client();
    const read = createReferencePriceReader({ client: c, sources: sources(), now: () => new Date(t), log: quiet, symbols: ["AAPL"] });
    await Promise.all([read(), read()]);
    expect(c.calls.filter((x) => x === "latestRoundData")).toHaveLength(1);
    t += 59_000;
    await read();
    expect(c.calls.filter((x) => x === "latestRoundData")).toHaveLength(1);
    t += 2_000;
    await read();
    expect(c.calls.filter((x) => x === "latestRoundData")).toHaveLength(2);
  });
});

describe("read-only", () => {
  const src = readFileSync(new URL("./reference-price.ts", import.meta.url), "utf8");
  it("the module has no write path in its source", () => {
    for (const word of ["createWalletClient", "walletClient", "sendTransaction", "sendRawTransaction", "writeContract", "signMessage", "signTransaction", "privateKeyToAccount", "viem/accounts", "simulateContract", "deployContract", "KEY"]) {
      expect(src, word).not.toContain(word);
    }
  });
  it("the client surface is two read methods and it only calls them", () => {
    expect(src).toMatch(/interface ReferenceClient \{\s*getChainId\(\)[^}]*readContract\([^}]*\}/);
    expect([...src.matchAll(/client\.(\w+)\(/g)].map((m) => m[1]).filter((m, i, a) => a.indexOf(m) === i).sort()).toEqual(["getChainId", "readContract"]);
    expect(src).toContain("chain: base");
  });
  it("exports nothing that signs or sends", () => {
    const names = Object.keys(mod).filter((n) => /reference|REFERENCE|mainnet|isUsMarket|humanNy|classify|BASE_MAINNET|STALE/.test(n));
    expect(names.length).toBeGreaterThan(3);
    for (const n of names) expect(n).not.toMatch(/send|write|sign|wallet|deploy|transact/i);
  });
});
