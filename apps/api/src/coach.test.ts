import type { CoachFinding } from "@alter/core";
import { schema } from "@alter/db";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const alice = testAccount("t8401");
const bob = testAccount("t8402");

let h: Harness;
let cookies: Record<string, string>;
beforeEach(async () => {
  h = await harness([alice, bob]);
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
});
afterEach(() => h.close());

const send = (who: string, method: "GET" | "POST", url: string) => h.app.inject({ method, url, headers: { cookie: cookies[who]! }, payload: method === "POST" ? {} : undefined });
const conditions = { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 5, maxExposurePct: 50 };

async function card(owner: string, sizeAmount: number, status: "armed" | "paused" = "armed") {
  const [row] = await h.db.db.insert(schema.cards).values({ ownerAccountId: owner, sourceText: `Made by you: buy with ${sizeAmount} ETH`, conditions, action: { tokenOut: TOKEN, sizeAmount }, status }).returning();
  return row!;
}

async function finding(owner: string, f: Partial<CoachFinding> & Pick<CoachFinding, "key" | "fix">) {
  const full: CoachFinding = { check: "slippage", cardId: null, tokenSymbol: "tAAPL", refusals: 2, lastAt: "2026-12-12T15:50:23.000Z", mistake: "Too big for the pool.", fixText: "Apply sets it smaller.", numbers: {}, ...f };
  await h.db.db.insert(schema.coachFindings).values({ ownerAccountId: owner, key: full.key, finding: full });
  return full;
}
const statusOf = async (owner: string, key: string) =>
  (await h.db.db.select().from(schema.coachFindings).where(and(eq(schema.coachFindings.ownerAccountId, owner), eq(schema.coachFindings.key, key))))[0]?.status;

describe("GET /coach", () => {
  it("lists only the owner's open findings", async () => {
    const c = await card(alice.accountId, 0.01);
    await finding(alice.accountId, { key: `${c.id}:slippage`, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    await finding(bob.accountId, { key: "owner:paused", fix: { kind: "none" } });
    const res = await send("alice", "GET", "/coach");
    expect(res.statusCode).toBe(200);
    expect(res.json().findings.map((f: CoachFinding) => f.key)).toEqual([`${c.id}:slippage`]);
  });
});

describe("POST /coach/:key/apply", () => {
  it("resize: sets the card's size, rewrites its sentence, marks the finding applied", async () => {
    const c = await card(alice.accountId, 0.01);
    const key = `${c.id}:slippage`;
    await finding(alice.accountId, { key, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    const res = await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`);
    expect(res.statusCode).toBe(200);
    const [after] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, c.id));
    expect(after!.action).toMatchObject({ sizeAmount: 0.00013 });
    expect(after!.sourceText.startsWith("Made by you: ")).toBe(true);
    expect(after!.sourceText).toContain("0.00013");
    expect(await statusOf(alice.accountId, key)).toBe("applied");
  });

  it("resize is refused when the card changed since the finding", async () => {
    const c = await card(alice.accountId, 0.005);
    const key = `${c.id}:slippage`;
    await finding(alice.accountId, { key, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`)).statusCode).toBe(409);
    expect(await statusOf(alice.accountId, key)).toBe("open");
  });

  it("resize is refused when it would copy another armed card", async () => {
    const c = await card(alice.accountId, 0.01);
    await card(alice.accountId, 0.00013);
    const key = `${c.id}:slippage`;
    await finding(alice.accountId, { key, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`)).statusCode).toBe(409);
  });

  it("delete_card: the card goes, as rejected", async () => {
    const c = await card(alice.accountId, 0.01);
    const key = `${c.id}:token_banned`;
    await finding(alice.accountId, { key, check: "token_banned", cardId: c.id, fix: { kind: "delete_card", cardId: c.id } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`)).statusCode).toBe(200);
    expect((await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, c.id)))[0]!.status).toBe("rejected");
  });

  it("raise_daily_cap: says what to sign, changes nothing, keeps the finding open", async () => {
    await card(alice.accountId, 0.01);
    await finding(alice.accountId, { key: "owner:daily_cap", check: "daily_cap", fix: { kind: "raise_daily_cap", toEth: 0.03 } });
    const res = await send("alice", "POST", `/coach/${encodeURIComponent("owner:daily_cap")}/apply`);
    expect(res.statusCode).toBe(200);
    expect(res.json().sign).toMatchObject({ what: "daily_cap", toEth: 0.03 });
    expect(await statusOf(alice.accountId, "owner:daily_cap")).toBe("open");
  });

  it("raise_daily_cap never proposes a cap at or below the current one", async () => {
    await h.db.db.insert(schema.charters).values({ ownerAccountId: alice.accountId, version: 1, hash: "h", statement: "s", allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.1, dailyCapAmount: 0.05, maxSlippageBps: 100 });
    await finding(alice.accountId, { key: "owner:daily_cap", check: "daily_cap", fix: { kind: "raise_daily_cap", toEth: 0.03 } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent("owner:daily_cap")}/apply`)).statusCode).toBe(409);
  });

  it("another owner's finding or card: 404", async () => {
    const c = await card(bob.accountId, 0.01);
    const key = `${c.id}:slippage`;
    await finding(bob.accountId, { key, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`)).statusCode).toBe(404);
    // Even a finding of alice's own that points at bob's card changes nothing.
    await finding(alice.accountId, { key, cardId: c.id, fix: { kind: "resize", cardId: c.id, fromEth: 0.01, toEth: 0.00013 } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent(key)}/apply`)).statusCode).toBe(404);
    expect((await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, c.id)))[0]!.action).toMatchObject({ sizeAmount: 0.01 });
  });
});

describe("GET /coach leaves out findings that no longer apply", () => {
  it("a finding on a paused card is hidden while no card is armed (nothing keeps it up to date)", async () => {
    const paused = await card(alice.accountId, 0.01, "paused");
    await finding(alice.accountId, { key: `${paused.id}:token_banned`, check: "token_banned", cardId: paused.id, fix: { kind: "delete_card", cardId: paused.id } });
    expect((await send("alice", "GET", "/coach")).json().findings).toEqual([]);
    await card(alice.accountId, 0.002);
    expect((await send("alice", "GET", "/coach")).json().findings).toHaveLength(1);
  });

  it("a card that is gone, or an owner-wide finding with no armed card left", async () => {
    const gone = await card(alice.accountId, 0.01);
    await h.db.db.update(schema.cards).set({ status: "rejected" }).where(eq(schema.cards.id, gone.id));
    await finding(alice.accountId, { key: `${gone.id}:slippage`, cardId: gone.id, fix: { kind: "none" } });
    await finding(alice.accountId, { key: "owner:paused", check: "paused", fix: { kind: "none" } });
    expect((await send("alice", "GET", "/coach")).json().findings).toEqual([]);
  });
});

describe("POST /coach/:key/dismiss", () => {
  it("hides it from the list", async () => {
    await card(alice.accountId, 0.01);
    await finding(alice.accountId, { key: "owner:paused", check: "paused", fix: { kind: "none" } });
    expect((await send("alice", "POST", `/coach/${encodeURIComponent("owner:paused")}/dismiss`)).statusCode).toBe(200);
    expect((await send("alice", "GET", "/coach")).json().findings).toEqual([]);
  });
});
