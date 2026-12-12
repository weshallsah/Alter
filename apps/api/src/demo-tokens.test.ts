import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { readDemoTokens } from "./routes/demo-tokens.js";

const A = "0x" + "a".repeat(40);

describe("GET /demo-tokens", () => {
  it("lists the tokens without a session", async () => {
    const tokens = [{ symbol: "tAAPL", name: "Test AAPL (testnet, not a real stock)", address: A }];
    const app = buildApp({ checkDb: async () => true, proxySecret: "", demoTokens: () => tokens });
    const res = await app.inject({ method: "GET", url: "/demo-tokens" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ tokens });
  });
  it("reads docs/base/deployed.json shape, lowercases, and skips bad rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "dt-"));
    const f = join(dir, "deployed.json");
    writeFileSync(f, JSON.stringify({ tokens: [{ symbol: "tNVDA", name: "Test NVDA", address: "0x" + "B".repeat(40) }, { symbol: "bad", address: "nope" }] }));
    expect(readDemoTokens(f)).toEqual([{ symbol: "tNVDA", name: "Test NVDA", address: "0x" + "b".repeat(40) }]);
  });
  it("is empty when the file is missing", () => {
    expect(readDemoTokens(join(tmpdir(), "does-not-exist.json"))).toEqual([]);
  });
});
