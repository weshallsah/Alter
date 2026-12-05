import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

const validCharter = {
  allowedTokens: ["0.0.1183558"],
  bannedTokens: [],
  maxTradeAmount: 2,
  dailyCapAmount: 10,
  maxSlippageBps: 100,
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
    const res = await app.inject({ method: "POST", url: "/charter", payload: { ...validCharter, maxTradeAmount: -1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("validation_error");
  });

  it("rejects the old USD field names", async () => {
    const app = buildApp({ checkDb: async () => true });
    const { maxTradeAmount: _dropped, ...rest } = validCharter;
    const res = await app.inject({ method: "POST", url: "/charter", payload: { ...rest, maxTradeUsd: 2 } });
    expect(res.statusCode).toBe(400);
  });

  it("answers 503, not a crash, when a route needs the database and there is none", async () => {
    const app = buildApp({ checkDb: async () => false });
    const res = await app.inject({ method: "GET", url: "/cards" });
    expect(res.statusCode).toBe(503);
  });

  it("owner actions need the owner key and say so", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "POST", url: "/wallet/pause", payload: { paused: true } });
    expect(res.statusCode).toBe(503);
  });

  it("does not save a Charter when on-chain sync is unavailable (no owner key): 503", async () => {
    const inserts: unknown[] = [];
    const db = { insert: (v: unknown) => (inserts.push(v), { values: () => ({ returning: async () => [] }) }) };
    const app = buildApp({ checkDb: async () => true, db: db as never, owner: null });
    const res = await app.inject({ method: "POST", url: "/charter", payload: { ...validCharter, allowedTokens: [] } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/not saved/);
    expect(inserts).toHaveLength(0);
  });

  it("does not save a Charter when the wallet contract cannot be reached: 503", async () => {
    const inserts: unknown[] = [];
    const db = { insert: (v: unknown) => (inserts.push(v), { values: () => ({ returning: async () => [] }) }) };
    const owner = { syncCharter: async () => { throw new Error("mirror node down"); } };
    const app = buildApp({ checkDb: async () => true, db: db as never, owner: owner as never });
    const res = await app.inject({ method: "POST", url: "/charter", payload: { ...validCharter, allowedTokens: [] } });
    expect(res.statusCode).toBe(503);
    expect(JSON.stringify(res.json())).toMatch(/could not be reached/);
    expect(inserts).toHaveLength(0);
  });

  it("rejects a bad approval ID with 400", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "POST", url: "/approvals/not-a-uuid", payload: { approved: true } });
    expect(res.statusCode).toBe(400);
  });
});
