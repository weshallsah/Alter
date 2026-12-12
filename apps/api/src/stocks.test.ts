import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { searchStocks } from "./routes/stocks.js";

const A = "0x" + "a".repeat(40);
const catalog = [
  { ticker: "AAPL", name: "Apple Inc." },
  { ticker: "RKT", name: "Rocket Companies, Inc." },
  { ticker: "TSLA", name: "Tesla, Inc." },
];
const demo = [{ symbol: "tAAPL", address: A }];

describe("stock search", () => {
  it("matches by name and tags the stock that has a test version", () => {
    const r = searchStocks(catalog, demo, "app");
    expect(r).toEqual([{ ticker: "AAPL", name: "Apple Inc.", testnetAddress: A, testnetSymbol: "tAAPL" }]);
  });
  it("matches by ticker prefix and lists test stocks first when empty", () => {
    expect(searchStocks(catalog, demo, "rk")[0]?.ticker).toBe("RKT");
    expect(searchStocks(catalog, demo, "")[0]?.ticker).toBe("AAPL");
  });
  it("GET /stocks works without a session and survives an unreachable catalog", async () => {
    const down = buildApp({ checkDb: async () => true, proxySecret: "", demoTokens: () => [{ symbol: "tAAPL", name: "x", address: A }], stockCatalog: async () => { throw new Error("offline"); } });
    const res = await down.inject({ method: "GET", url: "/stocks?q=aapl" });
    expect(res.statusCode).toBe(200);
    expect(res.json().stocks[0].testnetAddress).toBe(A);
  });
});
