import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

const validCharter = {
  allowedTokens: ["HBAR"],
  bannedTokens: [],
  maxTradeUsd: 25,
  dailyCapUsd: 100,
  maxSlippageBps: 50,
  statement: "Small trades only.",
};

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

  it("rejects an invalid charter body with 400", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "PUT", url: "/charter", payload: { ...validCharter, maxTradeUsd: -1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("validation_error");
  });

  it("accepts a valid charter body and reports the route as not built", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "PUT", url: "/charter", payload: validCharter });
    expect(res.statusCode).toBe(501);
  });
});
