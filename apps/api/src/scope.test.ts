import { schema } from "@alter/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearHabitCache } from "./routes/habits.js";
import { clearStatusCache } from "./routes/status.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness, type TestAccount } from "./test/helpers.js";

const alice = testAccount("0.0.8001", "ED25519");
const bob = testAccount("0.0.8002", "ECDSA");

interface Rows {
  vault: string;
  card: string;
  approval: string;
  decision: number;
  cookie: string;
}

let h: Harness;
const rows: Record<string, Rows> = {};

async function seed(account: TestAccount, label: string): Promise<Rows> {
  const vault = await giveVault(h, account);
  const db = h.db.db;
  await db.insert(schema.charters).values({
    ownerAccountId: account.accountId,
    version: 1,
    hash: `hash-${label}`,
    statement: `charter of ${label}`,
    allowedTokens: [TOKEN],
    bannedTokens: [],
    maxTradeAmount: 2,
    dailyCapAmount: 10,
    maxSlippageBps: 100,
  });
  const [card] = await db
    .insert(schema.cards)
    .values({
      ownerAccountId: account.accountId,
      sourceText: `card of ${label}`,
      conditions: { priceChangePct: -0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 50 },
      action: { tokenOut: TOKEN, sizeAmount: 2 },
      status: "armed",
    })
    .returning();
  const [intent] = await db
    .insert(schema.intents)
    .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 3, expectedSlippageBps: 50, hash: `ih-${label}`, reason: label })
    .returning();
  const [decision] = await db
    .insert(schema.decisions)
    .values({ intentId: intent!.id, verdict: "ask", checks: [], charterHash: `hash-${label}`, explanation: `ask of ${label}` })
    .returning();
  const [approval] = await db
    .insert(schema.approvals)
    .values({ ownerAccountId: account.accountId, intentId: intent!.id, scheduleId: `0.0.${label === "alice" ? 111 : 222}` })
    .returning();
  return { vault: vault.contractId, card: card!.id, approval: approval!.id, decision: decision!.id, cookie: await signIn(h.app, account) };
}

beforeAll(async () => {
  h = await harness([alice, bob]);
  rows.alice = await seed(alice, "alice");
  rows.bob = await seed(bob, "bob");
});
afterAll(() => h.close());

const get = (url: string, who: "alice" | "bob") => h.app.inject({ method: "GET", url, headers: { cookie: rows[who]!.cookie } });

describe("two accounts never see each other's rows", () => {
  it.each(["alice", "bob"] as const)("%s sees only their own cards, charter, decisions, approvals and vault", async (who) => {
    const mine = rows[who]!;
    const theirs = rows[who === "alice" ? "bob" : "alice"]!;

    const cards = (await get("/cards", who)).json().cards;
    expect(cards.map((c: { id: string }) => c.id)).toEqual([mine.card]);

    const charter = (await get("/charter", who)).json().charter;
    expect(charter.statement).toBe(`charter of ${who}`);

    const decisions = (await get("/decisions", who)).json().decisions;
    expect(decisions.map((d: { id: number }) => d.id)).toEqual([mine.decision]);

    for (const status of ["pending", "all"]) {
      const approvals = (await get(`/approvals?status=${status}`, who)).json().approvals;
      expect(approvals.map((a: { id: string }) => a.id)).toEqual([mine.approval]);
    }

    const me = (await get("/me", who)).json();
    expect(me.vault.contractId).toBe(mine.vault);

    clearStatusCache();
    const status = (await get("/status", who)).json();
    expect(status.wallet.contractId).toBe(mine.vault);
    expect(status.charter.statement).toBe(`charter of ${who}`);
    expect(status).not.toHaveProperty("owner");
    expect(status).not.toHaveProperty("ownerKeyInBackend");

    const cookie = mine.cookie;
    const patch = await h.app.inject({ method: "PATCH", url: `/cards/${theirs.card}/status`, headers: { cookie }, payload: { status: "paused" } });
    expect(patch.statusCode).toBe(404);
    const confirm = await h.app.inject({ method: "POST", url: `/cards/${theirs.card}/confirm`, headers: { cookie }, payload: { txIds: [] } });
    expect(confirm.statusCode).toBe(404);
    const answer = await h.app.inject({ method: "POST", url: `/approvals/${theirs.approval}`, headers: { cookie }, payload: { approved: false } });
    expect(answer.statusCode).toBe(404);
  });

  it("the other account's rows are untouched after those attempts", async () => {
    const bobCards = (await get("/cards", "bob")).json().cards;
    expect(bobCards[0].status).toBe("armed");
    const bobApprovals = (await get("/approvals", "bob")).json().approvals;
    expect(bobApprovals[0].status).toBe("pending");
  });

  it("both can arm a card for the same token at once", async () => {
    const res = await h.app.inject({ method: "PATCH", url: `/cards/${rows.alice!.card}/status`, headers: { cookie: rows.alice!.cookie }, payload: { status: "armed" } });
    expect(res.statusCode).toBe(200);
    expect((await get("/cards", "bob")).json().cards[0].status).toBe("armed");
  });

  it("/status shares only the worker's heartbeat and whether it is configured, never its detail", async () => {
    const detail = { configured: true, armedCards: 7, vaults: 2, ownersWithoutVault: 1, lastError: `vault 0xabc of ${bob.accountId} failed`, prices: {} };
    await h.db.db.insert(schema.workerStatus).values({ id: 1, lastTickAt: new Date(), detail }).onConflictDoUpdate({ target: schema.workerStatus.id, set: { detail } });
    clearStatusCache();
    const status = (await get("/status", "alice")).json();
    expect(Object.keys(status.worker).sort()).toEqual(["configured", "lastTickAt", "secondsAgo"]);
    expect(status.worker.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain(bob.accountId);
  });

  it("/status has no wallet for an account without a vault", async () => {
    const carol = testAccount("0.0.8003");
    const h2 = await harness([carol]);
    try {
      const cookie = await signIn(h2.app, carol);
      const status = (await h2.app.inject({ method: "GET", url: "/status", headers: { cookie } })).json();
      expect(status.wallet).toBeNull();
      expect(status.charter).toBeNull();
    } finally {
      await h2.close();
    }
  });
});

describe("/habits", () => {
  it("is public, needs an account, and says isOwner only for the signed-in account", async () => {
    clearHabitCache();
    const anon = await h.app.inject({ method: "GET", url: `/habits?account=${alice.accountId}` });
    expect(anon.statusCode).toBe(200);
    expect(anon.json().isOwner).toBe(false);
    expect(anon.json().habits[0].card).toBeNull();

    const asBob = (await get(`/habits?account=${alice.accountId}`, "bob")).json();
    expect(asBob.isOwner).toBe(false);
    expect(asBob.habits[0].card).toBeNull();

    const asAlice = (await get(`/habits?account=${alice.accountId}`, "alice")).json();
    expect(asAlice.isOwner).toBe(true);

    expect((await get(`/habits?account=${alice.accountId}&network=mainnet`, "alice")).json().isOwner).toBe(false);
  });
});

describe("every user route needs a session", () => {
  it.each([
    ["GET", "/me"],
    ["GET", "/status"],
    ["GET", "/cards"],
    ["GET", "/charter"],
    ["GET", "/decisions"],
    ["GET", "/approvals"],
    ["POST", "/vault"],
    ["POST", "/habits/arm"],
    ["POST", "/habits/reject"],
    ["GET", "/suggestions"],
    ["POST", "/suggestions/00000000-0000-4000-8000-000000000000/accept"],
    ["POST", "/suggestions/00000000-0000-4000-8000-000000000000/dismiss"],
    ["POST", "/charter/prepare"],
    ["POST", "/charter"],
    ["POST", "/wallet/refresh"],
    ["POST", "/auth/logout"],
  ] as const)("%s %s answers 401 without the cookie", async (method, url) => {
    const res = await h.app.inject({ method, url, payload: method === "POST" ? {} : undefined });
    expect(res.statusCode).toBe(401);
  });

  it("card and approval routes too", async () => {
    const id = rows.alice!.card;
    expect((await h.app.inject({ method: "PATCH", url: `/cards/${id}/status`, payload: { status: "paused" } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: `/cards/${id}/confirm`, payload: { txIds: [] } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: `/approvals/${rows.alice!.approval}`, payload: { approved: false } })).statusCode).toBe(401);
  });
});
