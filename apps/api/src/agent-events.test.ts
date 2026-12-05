import { randomUUID } from "node:crypto";
import { AgentEventsResponseSchema, AgentSummarySchema, type AgentEventKind, type AgentEventStatus } from "@alter/core";
import { schema } from "@alter/db";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { harness, RELAXED, SECRET, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const alice = testAccount("0.0.8201", "ED25519");
const bob = testAccount("0.0.8202", "ECDSA");
const BOB_TOKEN = "0.0.4343";
const ALICE_VAULT = "0x00000000000000000000000000000000000a8201";
const BOB_VAULT = "0x00000000000000000000000000000000000b8202";

let h: Harness;
let cookie: { alice: string; bob: string };
let aliceCard: string;
let bobCard: string;
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);

interface Ev {
  tick: string;
  at: Date;
  kind: AgentEventKind;
  status?: AgentEventStatus;
  owner?: string;
  vault?: string;
  cardId?: string;
  ms?: number;
  detail?: Record<string, unknown>;
}
const insert = (rows: Ev[]) =>
  h.db.db
    .insert(schema.agentEvents)
    .values(
      rows.map((r) => ({
        tickId: r.tick,
        at: r.at,
        kind: r.kind,
        status: r.status ?? "ok",
        ownerAccountId: r.owner ?? null,
        vault: r.vault ?? null,
        cardId: r.cardId ?? null,
        ms: r.ms ?? null,
        detail: r.detail ?? {},
      })),
    )
    .returning({ id: schema.agentEvents.id });

async function addCard(owner: string, tokenOut: string) {
  const [card] = await h.db.db
    .insert(schema.cards)
    .values({
      ownerAccountId: owner,
      sourceText: `card of ${owner}`,
      conditions: { priceChangePct: -1, windowMin: 5, minMinutesSinceLastTrade: 10, maxExposurePct: 50 },
      action: { tokenOut, sizeAmount: 1 },
      status: "armed",
    })
    .returning();
  return card!.id;
}

const get = (url: string, who?: string) => h.app.inject({ method: "GET", url, headers: who ? { cookie: who } : {} });

beforeAll(async () => {
  h = await harness([alice, bob], { agentStreamPollMs: 50, agentStreamHeartbeatMs: 200 });
  cookie = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
  aliceCard = await addCard(alice.accountId, TOKEN);
  bobCard = await addCard(bob.accountId, BOB_TOKEN);

  // Alice's card fired 3 minutes ago; its wait is 10 minutes.
  const [intent] = await h.db.db
    .insert(schema.intents)
    .values({ cardId: aliceCard, tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 1, expectedSlippageBps: 10, hash: "h", reason: "dip", createdAt: minsAgo(3) })
    .returning();
  await h.db.db.insert(schema.decisions).values({
    intentId: intent!.id,
    verdict: "allow",
    checks: [],
    charterHash: "c",
    explanation: "allowed",
    txId: "0.0.9@1.0",
    txStatus: "SUCCESS",
    createdAt: minsAgo(3),
  });

  const t0 = randomUUID();
  const t1 = randomUUID();
  const t2 = randomUUID();
  const t3 = randomUUID();
  const a = { owner: alice.accountId, vault: ALICE_VAULT };
  const b = { owner: bob.accountId, vault: BOB_VAULT };
  await insert([
    // Two hours ago: only in the 24h range.
    { tick: t0, at: minsAgo(120), kind: "tick_end", ms: 999, detail: { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 999, error: null } },
    { tick: t1, at: minsAgo(10), kind: "tick_start" },
    { tick: t1, at: minsAgo(10), kind: "lock", detail: { acquired: true } },
    { tick: t1, at: minsAgo(10), kind: "price_read", ms: 50, detail: { tokenId: TOKEN, priceHbar: 0.02 } },
    { tick: t1, at: minsAgo(10), kind: "price_read", ms: 70, detail: { tokenId: BOB_TOKEN, priceHbar: 0.5 } },
    { tick: t1, at: minsAgo(10), kind: "vault_read", ...a, ms: 200, detail: { vault: ALICE_VAULT, balanceHbar: 15 } },
    { tick: t1, at: minsAgo(10), kind: "card_eval", ...a, cardId: aliceCard, detail: { tokenId: TOKEN, outcome: "trigger" } },
    { tick: t1, at: minsAgo(10), kind: "charter_check", ...a, cardId: aliceCard, detail: { name: "per_trade_limit", pass: true, detail: "ok" } },
    { tick: t1, at: minsAgo(10), kind: "decision", ...a, cardId: aliceCard, detail: { verdict: "allow", rule: null, intentId: intent!.id, tokenId: TOKEN, amountHbar: 1 } },
    { tick: t1, at: minsAgo(10), kind: "swap_sent", ...a, cardId: aliceCard, ms: 900, detail: { intentId: intent!.id, txId: "0.0.9@1.0", txStatus: "SUCCESS", amountHbar: 1 } },
    { tick: t1, at: minsAgo(10), kind: "hcs_write", ...a, cardId: aliceCard, ms: 300, detail: { type: "decision", sequence: 7 } },
    { tick: t1, at: minsAgo(10), kind: "error", status: "fail", ...a, detail: { category: "mirror", where: "schedule_read", message: "HTTP 503" } },
    { tick: t1, at: minsAgo(10), kind: "vault_read", ...b, ms: 400, detail: { vault: BOB_VAULT, balanceHbar: 99 } },
    { tick: t1, at: minsAgo(10), kind: "card_eval", status: "skip", ...b, cardId: bobCard, detail: { tokenId: BOB_TOKEN, outcome: "no_trigger" } },
    { tick: t1, at: minsAgo(10), kind: "decision", ...b, cardId: bobCard, detail: { verdict: "refuse", rule: "daily_cap", intentId: randomUUID(), tokenId: BOB_TOKEN, amountHbar: 2 } },
    { tick: t1, at: minsAgo(10), kind: "hcs_write", status: "fail", ...b, cardId: bobCard, detail: { type: "decision", sequence: null, category: "hcs", error: "INVALID_TOPIC_ID" } },
    { tick: t1, at: minsAgo(10), kind: "error", status: "fail", ...b, detail: { category: "hcs", where: "hcs_write", message: "INVALID_TOPIC_ID" } },
    { tick: t1, at: minsAgo(10), kind: "tick_end", ms: 100, detail: { vaultsRead: 2, cardsEvaluated: 2, triggers: 1, decisions: 2, durationMs: 100, error: "hcs" } },
    { tick: t2, at: minsAgo(5), kind: "tick_start" },
    { tick: t2, at: minsAgo(5), kind: "tick_end", ms: 300, detail: { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 300, error: null } },
    { tick: t3, at: minsAgo(5), kind: "lock", status: "skip", detail: { acquired: false } },
    { tick: t3, at: minsAgo(5), kind: "tick_end", status: "skip", ms: 5, detail: { vaultsRead: 0, cardsEvaluated: 0, triggers: 0, decisions: 0, durationMs: 5, error: null } },
  ]);
});
afterAll(async () => {
  await h.close();
});

describe("GET /agent/events", () => {
  it("needs a session", async () => {
    expect((await get("/agent/events")).statusCode).toBe(401);
    expect((await get("/agent/summary")).statusCode).toBe(401);
    expect((await get("/agent/stream")).statusCode).toBe(401);
  });

  it("returns the owner's events and global ones, newest first, never another owner's", async () => {
    const res = await get("/agent/events", cookie.alice);
    expect(res.statusCode).toBe(200);
    const body = AgentEventsResponseSchema.parse(res.json());
    const ids = body.events.map((e) => e.id);
    expect(ids).toEqual([...ids].sort((x, y) => y - x));
    expect(body.cursor).toBe(ids[0]);
    expect(body.events.filter((e) => e.scope === "owner").map((e) => e.kind)).toEqual([
      "error",
      "hcs_write",
      "swap_sent",
      "decision",
      "charter_check",
      "card_eval",
      "vault_read",
    ]);
    expect(body.events.filter((e) => e.scope === "owner").every((e) => e.vault === ALICE_VAULT || e.vault === null)).toBe(true);
    // Bob's price read is global, but it would tell Alice which token Bob watches.
    expect(body.events.filter((e) => e.kind === "price_read").map((e) => e.detail)).toEqual([{ tokenId: TOKEN, priceHbar: 0.02 }]);
    expect(res.body).not.toContain(bob.accountId);
    expect(res.body).not.toContain(BOB_VAULT);
    expect(res.body).not.toContain(bobCard);
    expect(res.body).not.toContain(BOB_TOKEN);
  });

  it("scopes the other way too", async () => {
    const res = await get("/agent/events", cookie.bob);
    const body = AgentEventsResponseSchema.parse(res.json());
    expect(body.events.filter((e) => e.scope === "owner").map((e) => e.kind)).toEqual(["error", "hcs_write", "decision", "card_eval", "vault_read"]);
    expect(res.body).not.toContain(alice.accountId);
    expect(res.body).not.toContain(ALICE_VAULT);
    expect(res.body).not.toContain(aliceCard);
  });

  it("filters by kind and pages with since, before and limit", async () => {
    const kinds = AgentEventsResponseSchema.parse((await get("/agent/events?kind=tick_end,lock", cookie.alice)).json()).events;
    expect(new Set(kinds.map((e) => e.kind))).toEqual(new Set(["tick_end", "lock"]));
    expect(kinds).toHaveLength(6);

    const all = AgentEventsResponseSchema.parse((await get("/agent/events", cookie.alice)).json()).events;
    const sinceId = all[all.length - 3]!.id;
    const after = AgentEventsResponseSchema.parse((await get(`/agent/events?since=${sinceId}&limit=1`, cookie.alice)).json());
    // With since, the oldest new events come first in line, so a poller never skips any.
    expect(after.events.map((e) => e.id)).toEqual([all[all.length - 4]!.id]);
    expect(after.cursor).toBe(all[all.length - 4]!.id);
    const none = AgentEventsResponseSchema.parse((await get(`/agent/events?since=${all[0]!.id}`, cookie.alice)).json());
    expect(none).toEqual({ events: [], cursor: all[0]!.id });

    const before = AgentEventsResponseSchema.parse((await get(`/agent/events?before=${all[1]!.id}&limit=2`, cookie.alice)).json());
    expect(before.events.map((e) => e.id)).toEqual([all[2]!.id, all[3]!.id]);
  });

  it("rejects an unknown kind and a limit over 500", async () => {
    expect((await get("/agent/events?kind=secrets", cookie.alice)).statusCode).toBe(400);
    expect((await get("/agent/events?limit=501", cookie.alice)).statusCode).toBe(400);
  });

  it("answers only the web proxy when PROXY_SECRET is set", async () => {
    const guarded = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, secureCookies: false, proxySecret: "proxy-secret", rateLimits: RELAXED });
    try {
      for (const url of ["/agent/events", "/agent/stream", "/agent/summary"]) {
        expect((await guarded.inject({ method: "GET", url, headers: { cookie: cookie.alice } })).statusCode).toBe(403);
      }
      const ok = await guarded.inject({ method: "GET", url: "/agent/events", headers: { cookie: cookie.alice, "x-alter-proxy": "proxy-secret" } });
      expect(ok.statusCode).toBe(200);
    } finally {
      await guarded.close();
    }
  });
});

describe("GET /agent/summary", () => {
  it("counts alice's own steps and the shared ticks over the last hour", async () => {
    const res = await get("/agent/summary?range=1h", cookie.alice);
    expect(res.statusCode).toBe(200);
    const s = AgentSummarySchema.parse(res.json());
    expect(s.range).toBe("1h");
    // Two ticks ran in the last 10 minutes (100 ms and 300 ms); one was skipped for the lock.
    expect(s.ticks).toMatchObject({ count: 2, perMin: 0.2, p50Ms: 200, p95Ms: 290, skipped: 1 });
    expect(Date.parse(s.ticks.lastAt!)).toBeGreaterThan(Date.now() - 6 * 60_000);
    // Her vault read (200 ms) and the price read of her token (50 ms); p95 = 50 + 0.95 * 150.
    expect(s.mirrorReads).toEqual({ count: 2, failed: 0, p95Ms: 193 });
    expect(s.cardsEvaluated).toBe(1);
    expect(s.triggers).toBe(1);
    expect(s.decisions).toEqual({ allow: 1, ask: 0, refuse: 0 });
    expect(s.swaps).toEqual({ sent: 1, ok: 1, failed: 0, unknown: 0 });
    expect(s.schedules).toEqual({ created: 0, deleted: 0, failed: 0 });
    expect(s.hcs).toEqual({ writes: 1, failures: 0 });
    expect(s.feesHbar).toBe(0.061);
    expect(s.errors).toEqual({ mirror: 1, hcs: 0, swap: 0, other: 0 });
    expect(s.cards).toHaveLength(1);
    const card = s.cards[0]!;
    expect(card).toMatchObject({ id: aliceCard, tokenId: TOKEN, status: "armed", lastOutcome: "trigger", lastDecision: { verdict: "allow", rule: null } });
    expect(card.lastEvalAt).not.toBeNull();
    expect(card.lastTriggerAt).toBe(card.lastEvalAt);
    expect(card.cooldownLeftMin).toBeGreaterThan(6.8);
    expect(card.cooldownLeftMin).toBeLessThanOrEqual(7);
  });

  it("gives bob only his numbers", async () => {
    const s = AgentSummarySchema.parse((await get("/agent/summary?range=1h", cookie.bob)).json());
    // His vault read (400 ms) and the price read of his token (70 ms): 70 + 0.95 * 330.
    expect(s.mirrorReads).toEqual({ count: 2, failed: 0, p95Ms: 384 });
    expect(s.decisions).toEqual({ allow: 0, ask: 0, refuse: 1 });
    expect(s.swaps.sent).toBe(0);
    expect(s.hcs).toEqual({ writes: 0, failures: 1 });
    expect(s.feesHbar).toBe(0.001);
    expect(s.errors).toEqual({ mirror: 0, hcs: 1, swap: 0, other: 0 });
    expect(s.cards.map((c) => [c.id, c.lastOutcome, c.lastTriggerAt, c.lastDecision, c.cooldownLeftMin])).toEqual([[bobCard, "no_trigger", null, null, 0]]);
  });

  it("widens to 24 hours", async () => {
    const s = AgentSummarySchema.parse((await get("/agent/summary?range=24h", cookie.alice)).json());
    expect(s.ticks).toMatchObject({ count: 3, p50Ms: 300 });
    expect((await get("/agent/summary?range=7d", cookie.alice)).statusCode).toBe(400);
  });
});

interface Sse {
  events: { event: string; id?: string; data: unknown }[];
  done: boolean;
  wait(pred: (e: { event: string; data: unknown }) => boolean, ms?: number): Promise<{ event: string; data: unknown }>;
  close(): void;
}

/** Open the stream over real HTTP and parse what arrives. */
async function openStream(app: FastifyInstance, who: string, headers: Record<string, string> = {}, query = ""): Promise<{ status: number; sse: Sse }> {
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const abort = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/agent/stream${query}`, { headers: { cookie: who, ...headers }, signal: abort.signal });
  const sse: Sse = {
    events: [],
    done: false,
    async wait(pred, ms = 3000) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const hit = sse.events.find(pred);
        if (hit) return hit;
        if (sse.done) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`no matching event; got ${JSON.stringify(sse.events.map((e) => e.event))}`);
    },
    close: () => abort.abort(),
  };
  if (res.status === 200 && res.body) {
    void (async () => {
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let cut;
          while ((cut = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, cut);
            buf = buf.slice(cut + 2);
            const field = (name: string) => block.split("\n").find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
            const data = field("data");
            if (data !== undefined) sse.events.push({ event: field("event") ?? "message", id: field("id"), data: JSON.parse(data) });
          }
        }
      } catch {
        // aborted
      }
      sse.done = true;
    })();
  } else {
    await res.text();
    sse.done = true;
  }
  return { status: res.status, sse };
}

describe("GET /agent/stream", () => {
  beforeAll(async () => {
    await h.app.listen({ port: 0, host: "127.0.0.1" });
  });

  it("pushes a new event for the caller, not another owner's, with heartbeats", async () => {
    const { status, sse } = await openStream(h.app, cookie.alice);
    expect(status).toBe(200);
    try {
      await sse.wait((e) => e.event === "ready");
      const tick = randomUUID();
      const [mine, theirs] = await insert([
        { tick, at: new Date(), kind: "card_eval", owner: alice.accountId, vault: ALICE_VAULT, cardId: aliceCard, detail: { tokenId: TOKEN, outcome: "no_trigger" } },
        { tick, at: new Date(), kind: "card_eval", owner: bob.accountId, vault: BOB_VAULT, cardId: bobCard, detail: { tokenId: BOB_TOKEN, outcome: "no_trigger" } },
      ]);
      const [global] = await insert([{ tick, at: new Date(), kind: "tick_start" }]);
      const got = await sse.wait((e) => e.event === "agent_event" && (e.data as { id: number }).id === global!.id);
      expect(got.data).toMatchObject({ kind: "tick_start", scope: "global" });
      const pushed = sse.events.filter((e) => e.event === "agent_event");
      expect(pushed.map((e) => (e.data as { id: number }).id)).toEqual([mine!.id, global!.id]);
      expect(pushed.map((e) => e.id)).toEqual([String(mine!.id), String(global!.id)]);
      expect(pushed.some((e) => (e.data as { id: number }).id === theirs!.id)).toBe(false);
      await sse.wait((e) => e.event === "ping");
    } finally {
      sse.close();
    }
  });

  it("resumes after Last-Event-ID", async () => {
    const all = AgentEventsResponseSchema.parse((await get("/agent/events?kind=vault_read", cookie.alice)).json()).events;
    const { sse } = await openStream(h.app, cookie.alice, { "last-event-id": String(all[0]!.id - 1) });
    try {
      const got = await sse.wait((e) => e.event === "agent_event");
      expect(got.data).toMatchObject({ id: all[0]!.id, kind: "vault_read" });
    } finally {
      sse.close();
    }
  });

  it("frees its slot when the browser disconnects, and caps open streams per account", async () => {
    const streams = await Promise.all([1, 2, 3, 4].map(() => openStream(h.app, cookie.bob)));
    expect(streams.map((s) => s.status)).toEqual([200, 200, 200, 200]);
    const fifth = await openStream(h.app, cookie.bob);
    expect(fifth.status).toBe(429);
    streams[0]!.sse.close();
    let again = await openStream(h.app, cookie.bob);
    for (let i = 0; again.status !== 200 && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 50));
      again = await openStream(h.app, cookie.bob);
    }
    expect(again.status).toBe(200);
    for (const s of [...streams.slice(1), again]) s.sse.close();
  });

  it("ends after its lifetime so the browser reconnects", async () => {
    const short = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, secureCookies: false, proxySecret: "", rateLimits: RELAXED, agentStreamMaxMs: 200 });
    await short.listen({ port: 0, host: "127.0.0.1" });
    try {
      const { sse } = await openStream(short, cookie.alice);
      await sse.wait((e) => e.event === "ready");
      for (let i = 0; !sse.done && i < 50; i++) await new Promise((r) => setTimeout(r, 20));
      expect(sse.done).toBe(true);
    } finally {
      await short.close();
    }
  });
});
