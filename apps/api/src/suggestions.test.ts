import { candidateRules, ruleKeyOf, type SuggestionEvidence } from "@alter/core";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const alice = testAccount("0.0.8301", "ED25519");
const bob = testAccount("0.0.8302", "ECDSA");
const DAY = 86_400_000;

const evidence = (winRate: number, medianMovePct = 2.5): SuggestionEvidence => ({
  fires: 9,
  scored: 8,
  wins: Math.round(8 * winRate),
  winRate,
  medianMovePct,
  horizonMin: 1440,
  from: "2026-11-01T00:00:00.000Z",
  to: "2026-12-01T00:00:00.000Z",
  pricePoints: 720,
  examples: [],
});

let h: Harness;
let cookies: Record<string, string>;
beforeEach(async () => {
  h = await harness([alice, bob]);
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
});
afterEach(() => h.close());

const send = (who: string | null, method: "GET" | "POST", url: string) =>
  h.app.inject({ method, url, headers: who ? { cookie: cookies[who]! } : {}, payload: method === "POST" ? {} : undefined });

/** One suggestion row as the worker writes it. */
async function suggest(owner: string, o: { pick?: number; side?: "buy" | "sell"; winRate?: number; expiresInMs?: number; status?: "pending" | "dismissed" | "expired" } = {}) {
  const side = o.side ?? "buy";
  const rule = candidateRules(TOKEN, side, { maxTradeAmount: 2 })[o.pick ?? 0]!;
  const [row] = await h.db.db
    .insert(schema.suggestions)
    .values({
      ownerAccountId: owner,
      tokenId: TOKEN,
      side,
      conditions: rule.conditions,
      action: rule.action,
      evidence: evidence(o.winRate ?? 0.75),
      ruleKey: ruleKeyOf(rule),
      status: o.status ?? "pending",
      expiresAt: new Date(Date.now() + (o.expiresInMs ?? 3 * DAY)),
    })
    .returning();
  return row!;
}
const status = async (id: string) => (await h.db.db.select().from(schema.suggestions).where(eq(schema.suggestions.id, id)))[0]!;

describe("GET /suggestions", () => {
  it("lists the owner's pending, unexpired suggestions, best first, with words for each", async () => {
    await suggest(alice.accountId, { pick: 0, winRate: 0.7 });
    const best = await suggest(alice.accountId, { pick: 1, winRate: 0.9 });
    await suggest(alice.accountId, { pick: 2, expiresInMs: -1000 });
    await suggest(alice.accountId, { pick: 3, status: "dismissed" });
    await suggest(bob.accountId, { pick: 4 });
    await h.db.db.insert(schema.suggestionRuns).values({ ownerAccountId: alice.accountId, ranAt: new Date("2026-12-01T00:00:00Z"), detail: { tokens: 6, found: 2, failed: [] } });

    const res = await send("alice", "GET", "/suggestions");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.lastRunAt).toBe("2026-12-01T00:00:00.000Z");
    expect(body.suggestions.map((s: { id: string }) => s.id)[0]).toBe(best.id);
    expect(body.suggestions).toHaveLength(2);
    const [s] = body.suggestions;
    expect(s).toMatchObject({ tokenId: TOKEN, tokenSymbol: "SAUCE", side: "buy", waiting: null });
    expect(s.sentence).toMatch(/^When SAUCE falls 3% or more within 60 minutes, buy SAUCE with 1 HBAR/);
    expect(s.evidenceSentence).toContain("Past prices, not a forecast.");
  });

  it("is empty, with no last run, for an owner Alter has not looked at", async () => {
    expect((await send("bob", "GET", "/suggestions")).json()).toEqual({ suggestions: [], lastRunAt: null });
  });

  it("needs a session", async () => {
    expect((await send(null, "GET", "/suggestions")).statusCode).toBe(401);
  });
});

describe("POST /suggestions/:id/accept", () => {
  it("arms the suggestion as a card when the vault already allows the token", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const s = await suggest(alice.accountId);
    const res = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(res.statusCode).toBe(201);
    const { card, calls } = res.json();
    expect(calls).toEqual([]);
    expect(card).toMatchObject({ status: "armed", conditions: s.conditions, action: s.action });
    expect(card.sourceText).toMatch(/^Suggested by Alter: When SAUCE falls/);
    expect(await status(s.id)).toMatchObject({ status: "accepted", cardId: card.id });
    // It is a normal card from here on.
    const cards = (await send("alice", "GET", "/cards")).json().cards;
    expect(cards.map((c: { id: string }) => c.id)).toContain(card.id);
  });

  it("waits for the token-allow signature when the vault does not allow the token", async () => {
    await giveVault(h, alice);
    const s = await suggest(alice.accountId);
    const res = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(res.statusCode).toBe(201);
    const { card, calls } = res.json();
    expect(card.status).toBe("pending_allow");
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("setTokenAllowed");
    expect(await status(s.id)).toMatchObject({ status: "accepted", cardId: card.id });

    // The wallet prompt was cancelled: the suggestion stays listed with the signature it still needs.
    const listed = (await send("alice", "GET", "/suggestions")).json().suggestions;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: s.id, waiting: { cardId: card.id } });
    expect(listed[0].waiting.calls).toEqual(calls);

    // Signed: the card arms and the suggestion leaves the list.
    h.chain.allow((await h.db.db.select().from(schema.vaults))[0]!.address, TOKEN);
    const confirm = await h.app.inject({ method: "POST", url: `/cards/${card.id}/confirm`, headers: { cookie: cookies.alice! }, payload: { txIds: [] } });
    expect(confirm.json().card.status).toBe("armed");
    expect((await send("alice", "GET", "/suggestions")).json().suggestions).toEqual([]);
  });

  it("refuses a token the Charter bans, and leaves the suggestion pending", async () => {
    await giveVault(h, alice);
    await h.db.db.insert(schema.charters).values({
      ownerAccountId: alice.accountId,
      version: 1,
      hash: "h",
      statement: "s",
      allowedTokens: [],
      bannedTokens: [TOKEN],
      maxTradeAmount: 2,
      dailyCapAmount: 10,
      maxSlippageBps: 100,
    });
    const s = await suggest(alice.accountId);
    const res = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/Charter bans/);
    expect((await status(s.id)).status).toBe("pending");
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("needs a vault first", async () => {
    const s = await suggest(alice.accountId);
    const res = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect((await status(s.id)).status).toBe("pending");
  });

  it("refuses an expired, dismissed or already accepted suggestion", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const old = await suggest(alice.accountId, { expiresInMs: -1000 });
    expect((await send("alice", "POST", `/suggestions/${old.id}/accept`)).json().error).toMatch(/expired/);
    const gone = await suggest(alice.accountId, { pick: 1, status: "dismissed" });
    expect((await send("alice", "POST", `/suggestions/${gone.id}/accept`)).statusCode).toBe(409);
    const s = await suggest(alice.accountId, { pick: 2 });
    expect((await send("alice", "POST", `/suggestions/${s.id}/accept`)).statusCode).toBe(201);
    const again = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatch(/already accepted/);
    expect(await h.db.db.select().from(schema.cards)).toHaveLength(1);
  });

  it("refuses a rule that is already on as a card", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const s = await suggest(alice.accountId);
    await h.db.db.insert(schema.cards).values({ ownerAccountId: alice.accountId, sourceText: "mine", conditions: s.conditions, action: s.action, status: "armed" });
    const res = await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect(res.statusCode).toBe(409);
    expect((await status(s.id)).status).toBe("pending");
  });

  it("answers 404 for someone else's suggestion, and 401 without a session", async () => {
    await giveVault(h, bob);
    const s = await suggest(alice.accountId);
    expect((await send("bob", "POST", `/suggestions/${s.id}/accept`)).statusCode).toBe(404);
    expect((await send(null, "POST", `/suggestions/${s.id}/accept`)).statusCode).toBe(401);
    expect((await status(s.id)).status).toBe("pending");
  });
});

describe("POST /suggestions/:id/dismiss", () => {
  it("dismisses it, so it leaves the list; twice is fine", async () => {
    const s = await suggest(alice.accountId);
    expect((await send("alice", "POST", `/suggestions/${s.id}/dismiss`)).json()).toEqual({ suggestion: { id: s.id, status: "dismissed" } });
    expect((await send("alice", "POST", `/suggestions/${s.id}/dismiss`)).statusCode).toBe(200);
    expect((await status(s.id)).status).toBe("dismissed");
    expect((await send("alice", "GET", "/suggestions")).json().suggestions).toEqual([]);
  });

  it("will not dismiss an accepted one, nor someone else's", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const s = await suggest(alice.accountId);
    await send("alice", "POST", `/suggestions/${s.id}/accept`);
    expect((await send("alice", "POST", `/suggestions/${s.id}/dismiss`)).statusCode).toBe(409);
    const t = await suggest(alice.accountId, { pick: 1 });
    expect((await send("bob", "POST", `/suggestions/${t.id}/dismiss`)).statusCode).toBe(404);
    expect((await send(null, "POST", `/suggestions/${t.id}/dismiss`)).statusCode).toBe(401);
  });
});
