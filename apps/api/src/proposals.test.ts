import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { acceptedCard } from "./routes/proposals.js";

const card = (sizeAmount: number, status = "armed") => ({
  sourceText: "When SAUCE falls 0.5% within 1 minute, buy 5 HBAR of it.",
  status,
  conditions: { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 30, maxExposurePct: 50 },
  action: { tokenOut: "0.0.1183558", sizeAmount },
});
const change = { field: "action.sizeAmount" as const, from: 5, to: 2 };

describe("accepting a suggestion", () => {
  it("changes only the size, and the result is a valid card", () => {
    const next = acceptedCard(card(5), change);
    expect(next.action).toEqual({ tokenOut: "0.0.1183558", sizeAmount: 2 });
    expect(next.conditions).toEqual(card(5).conditions);
  });

  it("is refused when the card changed since the suggestion", () => {
    expect(() => acceptedCard(card(3), change)).toThrow(/now 3 HBAR, not 5 HBAR/);
  });

  it("is refused for a rejected card or an unknown field", () => {
    expect(() => acceptedCard(card(5, "rejected"), change)).toThrow(/rejected/);
    expect(() => acceptedCard(card(5), { ...change, field: "conditions.windowMin" as never })).toThrow(/Unknown change/);
  });

  it("is refused when the change would make an invalid card", () => {
    expect(() => acceptedCard(card(5), { ...change, to: -1 })).toThrow(/not be a valid card/);
  });
});

describe("POST /proposals/:id: accepting needs the owner's confirmation", () => {
  // No database: the body is checked first, so a request without confirmation never reaches it.
  const app = buildApp({ checkDb: async () => true });
  const post = (body: unknown) => app.inject({ method: "POST", url: `/proposals/${randomUUID()}`, payload: body as object });

  it("accept without confirmed is a 400", async () => {
    expect((await post({ accept: true })).statusCode).toBe(400);
    expect((await post({ accept: true, confirmed: false })).statusCode).toBe(400);
  });

  it("extra fields (another change, a status) are a 400", async () => {
    expect((await post({ accept: true, confirmed: true, to: 100 })).statusCode).toBe(400);
    expect((await post({ accept: false, status: "armed" })).statusCode).toBe(400);
  });

  it("a confirmed accept and a decline pass the body check (then need the database)", async () => {
    expect((await post({ accept: true, confirmed: true })).statusCode).toBe(503);
    expect((await post({ accept: false })).statusCode).toBe(503);
  });
});
