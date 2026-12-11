import { describe, expect, it } from "vitest";
import { listTokenizedStocks, parseStock } from "./stocks.js";

const stock = (symbol: string, address: string, extra: Record<string, unknown> = {}) => ({ contract_address: address, symbol, name: `${symbol} Inc.`, decimals: 8, multiplier: 1, ...extra });
const A = "0xB200000000000000000000000D3176ee4af1102d";
const B = "0xb200000000000000000000000000000000000002";

describe("parseStock", () => {
  it("lowercases the address and keeps the optional fields it knows", () => {
    expect(parseStock(stock("RKTc", A, { icon_url: "https://x/i.png", isin: "US1", total_supply: 5, ignored: true }))).toEqual({
      contract_address: A.toLowerCase(),
      symbol: "RKTc",
      name: "RKTc Inc.",
      decimals: 8,
      multiplier: 1,
      icon_url: "https://x/i.png",
      isin: "US1",
      total_supply: 5,
    });
  });
  it("defaults a missing multiplier to 1 and drops entries without an address, symbol or sane decimals", () => {
    expect(parseStock({ ...stock("X", A), multiplier: undefined })!.multiplier).toBe(1);
    expect(parseStock(stock("X", "0x123"))).toBeNull();
    expect(parseStock({ ...stock("X", A), symbol: 5 })).toBeNull();
    expect(parseStock({ ...stock("X", A), decimals: 99 })).toBeNull();
    expect(parseStock(null)).toBeNull();
  });
});

describe("listTokenizedStocks", () => {
  it("follows next_page_token with page_token until there is none", async () => {
    const urls: string[] = [];
    const pages: Record<string, unknown> = {
      "": { tokens: [stock("AAPLc", A), { nope: true }], next_page_token: "p2" },
      p2: { tokens: [stock("NVDAc", B)], next_page_token: "" },
    };
    const fakeFetch = (async (url: URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify(pages[url.searchParams.get("page_token") ?? ""]));
    }) as unknown as typeof fetch;
    const out = await listTokenizedStocks({ url: "https://stocks.test/v1/tokenized-stocks", fetch: fakeFetch });
    expect(out.map((s) => s.symbol)).toEqual(["AAPLc", "NVDAc"]);
    expect(urls).toEqual(["https://stocks.test/v1/tokenized-stocks", "https://stocks.test/v1/tokenized-stocks?page_token=p2"]);
  });
  it("stops on a repeated page token and on maxPages", async () => {
    let n = 0;
    const loop = (async () => new Response(JSON.stringify({ tokens: [stock("A", A)], next_page_token: "same" }), (n++, undefined))) as unknown as typeof fetch;
    expect((await listTokenizedStocks({ url: "https://s.test/", fetch: loop })).length).toBe(2);
    expect((await listTokenizedStocks({ url: "https://s.test/", fetch: loop, maxPages: 1 })).length).toBe(1);
  });
  it("throws on an HTTP error", async () => {
    const bad = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
    await expect(listTokenizedStocks({ url: "https://s.test/", fetch: bad })).rejects.toThrow(/HTTP 503/);
  });
});
