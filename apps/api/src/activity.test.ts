import { eq } from "drizzle-orm";
import { schema } from "@alter/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { errorCategory, RANGES, windowFor } from "./routes/activity.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness, type TestAccount } from "./test/helpers.js";

const alice = testAccount("0.0.8101", "ED25519");
const bob = testAccount("0.0.8102", "ECDSA");
const carol = testAccount("0.0.8103", "ED25519");
const OTHER = "0.0.4242";

interface Seeded {
  cookie: string;
  card: string;
  pausedCard: string;
  vaultId: string;
  vaultAddress: string;
}

let h: Harness;
const seeded: Record<"alice" | "bob" | "carol", Seeded> = {} as never;
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);

async function seed(account: TestAccount, label: "alice" | "bob" | "carol", verdicts: { verdict: "allow" | "ask" | "refuse"; mins: number; tx?: string; rule?: string }[]) {
  const db = h.db.db;
  const vault = await giveVault(h, account);
  await db.insert(schema.charters).values({
    ownerAccountId: account.accountId,
    version: 1,
    hash: `h-${label}`,
    statement: label,
    allowedTokens: [TOKEN],
    bannedTokens: [],
    maxTradeAmount: 2,
    dailyCapAmount: 10,
    maxSlippageBps: 100,
  });
  const conditions = { priceChangePct: -0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 50 };
  const [card] = await db
    .insert(schema.cards)
    .values({ ownerAccountId: account.accountId, sourceText: `armed ${label}`, conditions, action: { tokenOut: TOKEN, sizeAmount: 2 }, status: "armed" })
    .returning();
  const [paused] = await db
    .insert(schema.cards)
    .values({ ownerAccountId: account.accountId, sourceText: `paused ${label}`, conditions, action: { tokenOut: OTHER, sizeAmount: 1 }, status: "paused" })
    .returning();
  for (const [i, v] of verdicts.entries()) {
    const [intent] = await db
      .insert(schema.intents)
      .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: TOKEN, tokenOutSymbol: "SAUCE", amountIn: 1.5, expectedSlippageBps: 50, hash: `${label}-${i}`, reason: label })
      .returning();
    await db.insert(schema.decisions).values({
      intentId: intent!.id,
      verdict: v.verdict,
      checks: [],
      failedCheck: v.rule ?? null,
      charterHash: `h-${label}`,
      explanation: label,
      txStatus: v.tx ?? null,
      createdAt: minsAgo(v.mins),
    });
  }
  seeded[label] = {
    cookie: await signIn(h.app, account),
    card: card!.id,
    pausedCard: paused!.id,
    vaultId: vault.contractId,
    vaultAddress: vault.address,
  };
}

beforeAll(async () => {
  process.env.AGENT_ACCOUNT_ID = "0.0.7777";
  process.env.HCS_TOPIC_ID = "0.0.6666";
  h = await harness([alice, bob, carol]);
  h.chain.ops.topicMessageCount = async () => 321;
  const readWallet = h.chain.ops.readWallet!;
  h.chain.ops.readWallet = async (address) => ({ ...(await readWallet(address)), spentToday: 150_000_000n });

  await seed(alice, "alice", [
    { verdict: "allow", mins: 3, tx: "SUCCESS" },
    { verdict: "allow", mins: 4, tx: "CONTRACT_REVERT_EXECUTED" },
    { verdict: "refuse", mins: 10, rule: "daily_cap" },
    { verdict: "refuse", mins: 70, rule: "daily_cap" },
    { verdict: "ask", mins: 60 * 20 },
  ]);
  await seed(bob, "bob", [
    { verdict: "ask", mins: 2 },
    { verdict: "ask", mins: 5 },
    { verdict: "refuse", mins: 6, rule: "slippage" },
  ]);

  const db = h.db.db;
  await db.insert(schema.pricePoints).values([
    { tokenId: TOKEN, price: 0.021, reserveHbar: "1", reserveToken: "1", at: minsAgo(20) },
    { tokenId: TOKEN, price: 0.02, reserveHbar: "1", reserveToken: "1", at: minsAgo(5) },
    { tokenId: OTHER, price: 9, reserveHbar: "1", reserveToken: "1", at: minsAgo(5) },
  ]);
  await db.insert(schema.workerTicks).values([
    { at: minsAgo(1), durationMs: 300, vaultsRead: 2, decisions: 1 },
    { at: minsAgo(2), durationMs: 500, vaultsRead: 2, decisions: 0, error: `vault ${seeded.bob.vaultAddress} of ${bob.accountId} failed` },
    { at: minsAgo(90), durationMs: 100, vaultsRead: 1, decisions: 0 },
  ]);
});
afterAll(async () => {
  await h.close();
  delete process.env.AGENT_ACCOUNT_ID;
  delete process.env.HCS_TOPIC_ID;
});

const get = (url: string, who?: "alice" | "bob" | "carol") =>
  h.app.inject({ method: "GET", url, headers: who ? { cookie: seeded[who].cookie } : {} });

const identities = () => [
  alice.accountId,
  bob.accountId,
  seeded.alice.card,
  seeded.bob.card,
  seeded.alice.pausedCard,
  seeded.bob.pausedCard,
  seeded.alice.vaultId,
  seeded.bob.vaultId,
  seeded.alice.vaultAddress.slice(2),
  seeded.bob.vaultAddress.slice(2),
  String(alice.mirror.evm_address).slice(2),
  String(bob.mirror.evm_address).slice(2),
];

describe("GET /activity", () => {
  it("needs a session", async () => {
    expect((await get("/activity")).statusCode).toBe(401);
  });

  it("rejects an unknown range", async () => {
    expect((await get("/activity?range=2d", "alice")).statusCode).toBe(400);
  });

  it("cuts each range into the shared buckets", async () => {
    for (const range of ["1h", "24h", "7d"] as const) {
      const body = (await get(`/activity?range=${range}`, "alice")).json();
      const n = RANGES[range].ms / RANGES[range].bucketMs;
      expect(body.decisions).toHaveLength(n);
      expect(body.heartbeat.ticks).toHaveLength(n);
      expect(body.spend.series).toHaveLength(n);
      expect(body.bucketMs).toBe(RANGES[range].bucketMs);
    }
  });

  // The allowed trade that reverted on-chain (mins 4) counts as refused, by the vault.
  it("shows alice only her own decisions, cards, fires and spend", async () => {
    const body = (await get("/activity?range=1h", "alice")).json();
    const sum = (k: "allow" | "ask" | "refuse") => body.decisions.reduce((n: number, b: Record<"allow" | "ask" | "refuse", number>) => n + b[k], 0);
    expect({ allow: sum("allow"), ask: sum("ask"), refuse: sum("refuse") }).toEqual({ allow: 1, ask: 0, refuse: 2 });

    expect(body.cards.map((c: { id: string }) => c.id).sort()).toEqual([seeded.alice.card, seeded.alice.pausedCard].sort());
    const armed = body.cards.find((c: { id: string }) => c.id === seeded.alice.card);
    expect(armed.metrics).toMatchObject({ fires: 3, allowed: 1, refused: 2, asked: 0 });
    expect(armed.trades).toBe(1);
    expect(armed.refusedByRule).toEqual({ daily_cap: 1, onchain_rejected: 1 });
    expect(Date.parse(armed.metrics.lastFiredAt)).toBeGreaterThan(Date.now() - 4 * 60_000);

    expect(body.prices).toHaveLength(1);
    expect(body.prices[0]).toMatchObject({ tokenId: TOKEN, symbol: "SAUCE", cardIds: [seeded.alice.card] });
    expect(body.prices[0].points.map((p: { price: number }) => p.price)).toEqual([0.021, 0.02]);
    expect(body.prices[0].fires.map((f: { verdict: string }) => f.verdict)).toEqual(["refuse", "refuse", "allow"]);
    expect(body.prices[0].fires.every((f: { cardId: string }) => f.cardId === seeded.alice.card)).toBe(true);

    expect(body.spend).toMatchObject({ today: 1.5, cap: 10, perTrade: 2, source: "vault" });
    expect(body.spend.series.reduce((n: number, s: { hbar: number }) => n + s.hbar, 0)).toBe(1.5);
    expect(JSON.stringify(body)).not.toContain(bob.accountId);
    expect(JSON.stringify(body)).not.toContain(seeded.bob.card);
  });

  it("widens with the range", async () => {
    const day = (await get("/activity?range=24h", "alice")).json();
    const card = day.cards.find((c: { id: string }) => c.id === seeded.alice.card);
    expect(card.metrics).toMatchObject({ fires: 5, asked: 1, refused: 3 });
    expect(card.refusedByRule).toEqual({ daily_cap: 2, onchain_rejected: 1 });
  });

  it("shows bob only his", async () => {
    const body = (await get("/activity?range=1h", "bob")).json();
    const total = body.decisions.reduce((n: number, b: Record<"allow" | "ask" | "refuse", number>) => n + b.allow + b.ask + b.refuse, 0);
    expect(total).toBe(3);
    expect(body.cards.map((c: { id: string }) => c.id).sort()).toEqual([seeded.bob.card, seeded.bob.pausedCard].sort());
    expect(body.prices[0].fires.map((f: { verdict: string }) => f.verdict)).toEqual(["refuse", "ask", "ask"]);
    expect(body.spend.series.every((s: { hbar: number }) => s.hbar === 0)).toBe(true);
    expect(JSON.stringify(body)).not.toContain(alice.accountId);
  });

  it("shares the worker heartbeat with errors reduced to their kind", async () => {
    const body = (await get("/activity?range=1h", "alice")).json();
    expect(Date.parse(body.heartbeat.lastTickAt)).toBeGreaterThan(Date.now() - 2 * 60_000);
    expect(body.heartbeat.ticks.reduce((n: number, t: { count: number }) => n + t.count, 0)).toBe(2);
    expect(body.heartbeat.avgMs).toBe(400);
    expect(body.heartbeat.errors).toEqual([{ at: expect.any(String), error: "other" }]);
    expect(body.heartbeat.ticks.filter((t: { error?: string }) => t.error).map((t: { error: string }) => t.error)).toEqual(["other"]);
    const text = JSON.stringify(body.heartbeat);
    for (const id of identities()) expect(text).not.toContain(id);
  });

  it("falls back to the charter when the vault cannot be read", async () => {
    const readWallet = h.chain.ops.readWallet;
    h.chain.ops.readWallet = async () => {
      throw new Error("mirror down");
    };
    try {
      const body = (await get("/activity?range=1h", "alice")).json();
      expect(body.spend).toMatchObject({ today: 1.5, cap: 10, perTrade: 2, source: "charter" });
    } finally {
      h.chain.ops.readWallet = readWallet;
    }
  });
});

describe("GET /network", () => {
  it("is public and counts everyone", async () => {
    const res = await get("/network?range=1h");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      vaults: 2,
      armedCards: 2,
      ticks: 2,
      decisions: { allow: 1, ask: 2, refuse: 3 },
      agentBalanceHbar: 10,
      hcsMessages: 321,
    });
    expect(body.series).toHaveLength(60);
    expect(body.decisionsPerMin.ask).toBeGreaterThan(0);
    expect(Date.parse(body.lastTickAt)).toBeGreaterThan(Date.now() - 2 * 60_000);
  });

  it("leaks no account, vault, card or agent identity, signed in or not", async () => {
    for (const who of [undefined, "alice", "bob"] as const) {
      for (const range of ["1h", "24h", "7d"]) {
        const text = (await get(`/network?range=${range}`, who)).body;
        for (const id of [...identities(), "0.0.7777", "0.0.6666"]) expect(text).not.toContain(id);
        expect(text).not.toMatch(/\b0\.0\.\d+\b/);
      }
    }
  });
});

describe("helpers", () => {
  it("aligns the window to whole buckets ending in the current one", () => {
    const now = Date.parse("2026-12-05T10:07:31Z");
    const w = windowFor("1h", now);
    expect(w.buckets).toHaveLength(60);
    expect(new Date(w.last).toISOString()).toBe("2026-12-05T10:07:00.000Z");
    expect(new Date(w.from).toISOString()).toBe("2026-12-05T09:08:00.000Z");
  });

  it("reduces worker error text to a category", () => {
    expect(errorCategory("mirror node GET /api/v1/accounts/0.0.81: HTTP 503")).toBe("mirror");
    expect(errorCategory("fetch failed")).toBe("mirror");
    expect(errorCategory("HCS entry is 1100 bytes; the limit is 1024")).toBe("hcs");
    expect(errorCategory("TopicMessageSubmitTransaction failed: INVALID_TOPIC_ID")).toBe("hcs");
    expect(errorCategory("vault 0xabc of 0.0.81 failed: CONTRACT_REVERT_EXECUTED")).toBe("swap");
    expect(errorCategory("ownerSwap slippage too high")).toBe("swap");
    expect(errorCategory("vault 0xabc of 0.0.81 failed: owner wrote something odd")).toBe("other");
  });
});

describe("GET /activity with trades whose receipt was lost", () => {
  beforeAll(async () => {
    await seed(carol, "carol", [
      { verdict: "allow", mins: 3, tx: "UNKNOWN" },
      { verdict: "allow", mins: 4, tx: "UNKNOWN" },
      { verdict: "allow", mins: 5, tx: "UNKNOWN" },
    ]);
    const db = h.db.db;
    const settle = async (hash: string, status: string) => {
      const [intent] = await db.select().from(schema.intents).where(eq(schema.intents.hash, hash));
      await db.insert(schema.decisions).values({
        intentId: intent!.id,
        event: "settled",
        verdict: "allow",
        checks: [],
        charterHash: "h-carol",
        explanation: "settled",
        txStatus: status,
        createdAt: minsAgo(2),
      });
    };
    await settle("carol-1", "CONTRACT_REVERT_EXECUTED");
    await settle("carol-2", "SUCCESS");
  });

  it("counts an unsettled trade as pending, not refused, and a settled one by its real status", async () => {
    const body = (await get("/activity?range=1h", "carol")).json();
    const sum = (k: "allow" | "ask" | "refuse") => body.decisions.reduce((n: number, b: Record<"allow" | "ask" | "refuse", number>) => n + b[k], 0);
    expect({ allow: sum("allow"), ask: sum("ask"), refuse: sum("refuse") }).toEqual({ allow: 2, ask: 0, refuse: 1 });
    const armed = body.cards.find((c: { id: string }) => c.id === seeded.carol.card);
    expect(armed.metrics).toMatchObject({ fires: 3, allowed: 2, refused: 1 });
    expect(armed.trades).toBe(1);
    expect(armed.refusedByRule).toEqual({ onchain_rejected: 1 });
    expect(body.prices[0].fires.map((f: { verdict: string }) => f.verdict)).toEqual(["allow", "refuse", "allow"]);
    expect(body.spend.series.reduce((n: number, s: { hbar: number }) => n + s.hbar, 0)).toBe(1.5);
  });
});
