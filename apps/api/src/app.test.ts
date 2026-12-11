import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

describe("api", () => {
  it("GET /health returns ok when the database answers", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: "up" });
  });

  it("GET /health returns 503 when the database is down", async () => {
    const app = buildApp({ checkDb: async () => false });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "degraded", db: "down" });
  });

  it("answers 503, not a crash, when a route needs the database and there is none", async () => {
    const app = buildApp({ checkDb: async () => false });
    expect((await app.inject({ method: "GET", url: "/cards" })).statusCode).toBe(503);
    expect((await app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: "0x00000000000000000000000000000000000000a5" } })).statusCode).toBe(503);
  });

  it("has no backend-signed owner routes any more", async () => {
    const app = buildApp({ checkDb: async () => true });
    for (const url of ["/wallet/pause", "/wallet/deposit", "/wallet/withdraw"]) {
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(404);
    }
    expect((await app.inject({ method: "PUT", url: "/charter", payload: {} })).statusCode).toBe(404);
  });
});
