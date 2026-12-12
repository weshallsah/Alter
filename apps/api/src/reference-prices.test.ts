import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

const prices = [
  { symbol: "AAPL", price: 341.38, updatedAt: "2026-12-11T19:35:47Z", state: "closed" as const, paused: false, text: "market closed, last close Fri 11 Dec 2026, 14:35 ET" },
  { symbol: "TSLA", price: 350.41, updatedAt: "2026-12-11T19:35:47Z", state: "stale" as const, paused: true, text: "reference paused during a corporate action (registry flag), last update Fri 11 Dec 2026, 14:35 ET" },
  { symbol: "NVDA", price: 180.1, updatedAt: "2026-12-11T19:35:47Z", state: "closed" as const, paused: null, text: "market closed; pause flag unavailable" },
];

describe("GET /reference-prices", () => {
  it("answers without a session, with the label and the prices", async () => {
    const app = buildApp({ checkDb: async () => true, proxySecret: "", referencePrices: async () => prices });
    const res = await app.inject({ method: "GET", url: "/reference-prices" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ label: "Real stock reference (Chainlink, Base mainnet). Display only.", prices });
  });
  it("carries no key or secret", async () => {
    const app = buildApp({ checkDb: async () => true, proxySecret: "", referencePrices: async () => prices });
    const body = (await app.inject({ method: "GET", url: "/reference-prices" })).body;
    expect(body).not.toMatch(/key|secret|0x[0-9a-f]{40}/i);
  });
});
