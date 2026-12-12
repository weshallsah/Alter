import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

// Acceptance tests, docs/watch/contract.md §12 (api watch), green at stage 8.
// The fake chain's token: tAAPL, 6 decimals, 0.05 ETH each (1 ETH buys 20). Vault limits 0.002 ETH a trade, 0.01 a day.

const alice = testAccount("t9601");
const bob = testAccount("t9602");
const ZERO = "0x0000000000000000000000000000000000000000";
const HOUR = 3_600_000;
const ws = schema as unknown as Record<string, any>;

let h: Harness;
let cookies: Record<string, string>;
let vaults: Record<string, string>;
beforeEach(async () => {
  h = await harness([alice, bob]);
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
  vaults = {};
  for (const [name, acc] of [["alice", alice], ["bob", bob]] as const) {
    const v = await giveVault(h, acc);
    h.chain.allow(v.address, TOKEN);
    vaults[name] = v.address.toLowerCase();
    await h.db.db.insert(schema.charters).values({ ownerAccountId: acc.accountId, version: 1, hash: `h-${name}`, statement: "test", allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.002, dailyCapAmount: 0.01, maxSlippageBps: 100 });
  }
  // A fresh, configured worker: the agent path is open.
  await h.db.db.insert(schema.workerStatus).values({ id: 1, lastTickAt: new Date(), detail: { configured: true } }).onConflictDoUpdate({ target: schema.workerStatus.id, set: { lastTickAt: new Date() } });
});
afterEach(() => h.close());

const hold = (who: "alice" | "bob", units: bigint) => h.chain.vaults.get(vaults[who]!)!.tokens.set(TOKEN, units);
const send = (who: string, method: "GET" | "POST", url: string, payload?: object) =>
  h.app.inject({ method, url, headers: { cookie: cookies[who]! }, payload: method === "POST" ? (payload ?? {}) : undefined });
const answer = (who: string, id: string, body: object) => send(who, "POST", `/watch/alerts/${id}/answer`, body);

/** A pending alert straight into the table; red with "not implemented" until the stage 6 migration exists. */
async function alertFor(owner: string, o: Record<string, unknown> = {}) {
  if (!ws.watchAlerts) throw new Error("not implemented: schema.watchAlerts (contract §3, stage 6; routes stage 8)");
  const [row] = await h.db.db
    .insert(ws.watchAlerts)
    .values({
      ownerAccountId: owner,
      tokenId: TOKEN,
      tokenSymbol: "tAAPL",
      ticker: "AAPL",
      direction: "fall",
      confidence: "low",
      trigger: "news",
      move: { side: "sell", pct: 25 },
      text: "tAAPL is likely to fall (low confidence). 2 sources report bad news in the last 2 h. I'd sell 25% now. What about you?",
      evidence: { pattern: { reason: "flat", currentMovePct: 0.2, similar: 0, fell: 0, rose: 0, baseFell: 0.2, baseRose: 0.2, lowerBound: null, since: "2026-09-18" }, storyIds: ["AAPL:a", "AAPL:b"], headlines: [], recordedPubAt: {}, newsUnread: null },
      trace: { suppressedBy: null },
      expiresAt: new Date(Date.now() + HOUR),
      origin: "live",
      ...o,
    })
    .returning();
  return row as { id: string; [k: string]: any };
}
const alertRow = async (id: string) => (await h.db.db.select().from(ws.watchAlerts).where(eq(ws.watchAlerts.id, id)))[0] as any;
const counts = async () => ({ orders: (await h.db.db.select().from(schema.chatOrders)).length, cards: (await h.db.db.select().from(schema.cards)).length });

describe("owner scope", () => {
  it("another owner's alert: not listed, and 404 on answer, read and prepare-through-answer; bob's alert is untouched", async () => {
    hold("bob", 40_000n);
    const b = await alertFor(bob.accountId);
    const list = await send("alice", "GET", "/watch/alerts?status=recent");
    expect(list.statusCode).toBe(200);
    expect(list.json().alerts.map((a: { id: string }) => a.id)).not.toContain(b.id);
    for (const res of [await answer("alice", b.id, { kind: "do_it" }), await answer("alice", b.id, { kind: "text", text: "sell 50%" }), await send("alice", "POST", `/watch/alerts/${b.id}/read`)]) {
      expect(res.statusCode).toBe(404);
      expect(res.json().error ?? res.json().message).toBe("No Watch alert with that ID.");
    }
    expect(await alertRow(b.id)).toMatchObject({ status: "pending", prepared: null, readAt: null, answerText: null });
  });

  it("another owner's alertId on /trade/orders → 404; no order, bob's alert untouched", async () => {
    hold("alice", 12_345n);
    hold("bob", 12_345n);
    const b = await alertFor(bob.accountId);
    // Bob prepared his own sell, so a byte-for-byte copy of his amount is what alice would need.
    await answer("bob", b.id, { kind: "text", text: "sell 50%" });
    const before = await alertRow(b.id);
    const res = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006172", alertId: b.id });
    expect(res.statusCode).toBe(404);
    expect(res.json().error ?? res.json().message).toBe("No Watch alert with that ID.");
    expect((await counts()).orders).toBe(0);
    expect(await alertRow(b.id)).toEqual(before);
    expect(before).toMatchObject({ status: "pending", chatOrderId: null });
  });

  it("another owner's alertId on POST /cards → 404; no card, bob's alert untouched", async () => {
    hold("bob", 40_000n);
    const b = await alertFor(bob.accountId);
    const prep = await answer("bob", b.id, { kind: "text", text: "sell 30% if it falls 3% in 1h" });
    const { prefill } = prep.json().prepared;
    const before = await alertRow(b.id);
    const res = await send("alice", "POST", "/cards", { ...prefill, confirmed: true, once: true, alertId: b.id });
    expect(res.statusCode).toBe(404);
    expect(res.json().error ?? res.json().message).toBe("No Watch alert with that ID.");
    expect((await counts()).cards).toBe(0);
    expect(await alertRow(b.id)).toEqual(before);
  });

  it("POST /cards with an expired or already-answered alertId → 409 and no card", async () => {
    hold("alice", 40_000n);
    const a = await alertFor(alice.accountId);
    const { prefill } = (await answer("alice", a.id, { kind: "text", text: "sell 30% if it falls 3% in 1h" })).json().prepared;
    await h.db.db.update(ws.watchAlerts).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(ws.watchAlerts.id, a.id));
    const expired = await send("alice", "POST", "/cards", { ...prefill, confirmed: true, once: true, alertId: a.id });
    expect(expired.statusCode).toBe(409);
    expect(expired.json().error ?? expired.json().message).toMatch(/^This alert ran out at \d\d:\d\d New York time\. Nothing was traded\.$/);

    const b = await alertFor(alice.accountId, { status: "ignored", decidedAt: new Date() });
    const answered = await send("alice", "POST", "/cards", { ...prefill, confirmed: true, once: true, alertId: b.id });
    expect(answered.statusCode).toBe(409);
    expect(answered.json().error ?? answered.json().message).toBe("You already answered this alert (ignored).");
    expect((await counts()).cards).toBe(0);
  });

  it("fixture alerts are hidden unless WATCH_FIXTURES=1", async () => {
    const f = await alertFor(alice.accountId, { origin: "fixture" });
    const list = await send("alice", "GET", "/watch/alerts?status=recent");
    expect(list.json().alerts.map((a: { id: string }) => a.id)).not.toContain(f.id);
  });
});

describe("consent: /answer only prepares", () => {
  it("writes 0 rows to chat_orders and cards for do_it, every text kind, and ignore", async () => {
    hold("alice", 40_000n);
    const before = await counts();
    const bodies = [
      { kind: "do_it" },
      { kind: "text", text: "sell 50%" },
      { kind: "text", text: "sell 0.001 tAAPL" },
      { kind: "text", text: "buy 0.0001 eth" },
      { kind: "text", text: "sell 30% if it falls 3% in 1h" },
      { kind: "text", text: "no" },
      { kind: "text", text: "maybe later" },
      { kind: "ignore" },
    ];
    const replies = [];
    for (const body of bodies) {
      const a = await alertFor(alice.accountId);
      const res = await answer("alice", a.id, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(200);
      replies.push(res.json());
      // Close it so the next alert may be pending for the same stock.
      await h.db.db.update(ws.watchAlerts).set({ status: "expired" }).where(eq(ws.watchAlerts.id, a.id));
    }
    expect(await counts()).toEqual(before);
    expect(replies[0].prepared).toMatchObject({ kind: "trade", agent: { can: true } });
    expect(replies[4].prepared).toMatchObject({ kind: "make_card" });
    expect(replies[4].prepared.prefill).toBeTruthy();
    expect(replies[6]).toEqual({ next: "chat" });
    for (const r of replies) expect(JSON.stringify(r)).not.toMatch(/"calls"/);
  });

  it("'no' and Ignore set the alert ignored with decidedAt; a second answer is refused", async () => {
    const a = await alertFor(alice.accountId);
    const res = await answer("alice", a.id, { kind: "ignore" });
    expect(res.json()).toMatchObject({ alert: { id: a.id, status: "ignored" } });
    expect(Date.parse(res.json().alert.decidedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect((await alertRow(a.id)).status).toBe("ignored");
    const again = await answer("alice", a.id, { kind: "ignore" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error ?? again.json().message).toBe("You already answered this alert (ignored).");

    const b = await alertFor(alice.accountId);
    await answer("alice", b.id, { kind: "text", text: "no, wait" });
    expect(await alertRow(b.id)).toMatchObject({ status: "ignored", answerText: "no, wait" });
  });

  it("an expired alert is refused with its New York time, and nothing is traded", async () => {
    const expiresAt = new Date(Date.now() - HOUR);
    const a = await alertFor(alice.accountId, { createdAt: new Date(Date.now() - 2 * HOUR), expiresAt });
    const res = await answer("alice", a.id, { kind: "do_it" });
    const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).format(expiresAt);
    expect(res.statusCode).toBe(409);
    expect(res.json().error ?? res.json().message).toBe(`This alert ran out at ${hhmm} New York time. Nothing was traded.`);
  });
});

describe("the amount the owner confirms is the amount prepared", () => {
  it("held 12,345 units, 'sell 50%' → 0.006172; a different string is refused; the same string makes one order and acts the alert", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    const res = await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    expect(res.statusCode).toBe(200);
    const { prepared } = res.json();
    expect(prepared.block).toEqual({ kind: "trade", side: "sell", tokenId: TOKEN, tokenSymbol: "tAAPL", amount: "0.006172", alertId: a.id });
    expect((await alertRow(a.id)).prepared).toMatchObject({ side: "sell", amount: "0.006172" });

    const off = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006173", alertId: a.id });
    expect(off.statusCode).toBe(409);
    expect(off.json().error ?? off.json().message).toBe("The amount changed since you saw it. Look again.");
    expect((await counts()).orders).toBe(0);

    const ok = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006172", alertId: a.id });
    expect(ok.statusCode).toBe(201);
    const orders = await h.db.db.select().from(schema.chatOrders);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.amount).toBe("0.006172");
    expect(await alertRow(a.id)).toMatchObject({ status: "acted", chatOrderId: orders[0]!.id });
  });

  it("/trade/orders with an alertId takes no pct", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    expect((await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, pct: 50, alertId: a.id })).statusCode).toBe(400);
  });
});

describe("agent path only: refusals say why, with the size that fits", () => {
  it("over today's cap → 200 with exactly { refusal: { side, reason, fits } }, never prepared, alert still pending", async () => {
    hold("alice", 40_000n);
    h.chain.setLimits(vaults.alice!, 2_000_000_000_000_000n, 200_000_000_000_000n); // 0.002 a trade, 0.0002 a day
    const a = await alertFor(alice.accountId);
    const res = await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      refusal: {
        side: "sell",
        reason: "The agent has traded 0 of its 0.0002 ETH for today, so Alter can't make this trade for you.",
        fits: { amount: "0.004", pct: 10, ethMoved: 0.0002 },
      },
    });
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: null });
  });

  it("a buy over today's cap → refusal with side buy and the ETH that fits (no pct); the offer is a smaller buy", async () => {
    h.chain.setLimits(vaults.alice!, 2_000_000_000_000_000n, 200_000_000_000_000n); // 0.002 a trade, 0.0002 a day
    const a = await alertFor(alice.accountId, { direction: "rise", move: { side: "buy", eth: 0.001 } });
    const res = await answer("alice", a.id, { kind: "text", text: "buy 0.001 eth" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      refusal: {
        side: "buy",
        reason: "The agent has traded 0 of its 0.0002 ETH for today, so Alter can't make this trade for you.",
        fits: { amount: "0.0002", ethMoved: 0.0002 },
      },
    });
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: null });
  });

  it("a revoked agent → refusal with fits null, and no word about signing", async () => {
    hold("alice", 40_000n);
    h.chain.setAgent(vaults.alice!, ZERO);
    const a = await alertFor(alice.accountId);
    const res = await answer("alice", a.id, { kind: "do_it" });
    expect(Object.keys(res.json())).toEqual(["refusal"]);
    expect(res.json().refusal.fits).toBeNull();
    expect(res.json().refusal.reason).not.toMatch(/sign/i);
  });

  it("an open order when the owner confirms → 409 with the reason, the alert failed; a new alert for that stock is then allowed", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    await h.db.db.insert(schema.chatOrders).values({ ownerAccountId: alice.accountId, side: "buy", tokenId: TOKEN, tokenSymbol: "tAAPL", amount: "0.0001" });
    const res = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006172", alertId: a.id });
    expect(res.statusCode).toBe(409);
    const reason = "The agent is still sending your last trade. Wait for it to finish.";
    expect(res.json().error ?? res.json().message).toBe(reason);
    expect(await alertRow(a.id)).toMatchObject({ status: "failed", reason });
    await expect(alertFor(alice.accountId)).resolves.toBeTruthy();
  });

  it("an order the worker dropped after 2 minutes sets its alert failed with the order's error", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    const ok = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006172", alertId: a.id });
    const orderId = ok.json().order.id;
    const error = "The agent did not reach this trade within 2 minutes. Nothing was traded.";
    await h.db.db.update(schema.chatOrders).set({ status: "failed", error }).where(eq(schema.chatOrders.id, orderId));
    const list = await send("alice", "GET", "/watch/alerts?status=recent");
    expect(list.json().alerts.find((x: { id: string }) => x.id === a.id)).toMatchObject({ status: "failed", reason: error });
  });
});

describe("one-shot card", () => {
  it("a conditional answer prepares a once card; confirming it sets once and acts the alert with card_id", async () => {
    hold("alice", 40_000n);
    const a = await alertFor(alice.accountId);
    const res = await answer("alice", a.id, { kind: "text", text: "sell 30% if it falls 3% in 1h" });
    const { prepared } = res.json();
    expect(prepared.kind).toBe("make_card");
    expect(prepared.confirmText.endsWith("This card runs once: after its first trade it pauses itself.")).toBe(true);
    expect(prepared.prefill.conditions).toMatchObject({ priceChangePct: -3, windowMin: 60, maxExposurePct: 0 });
    const made = await send("alice", "POST", "/cards", { ...prepared.prefill, confirmed: true, once: true, alertId: a.id });
    expect(made.statusCode).toBeLessThan(300);
    const [card] = await h.db.db.select().from(schema.cards);
    expect((card as any).once).toBe(true);
    expect(await alertRow(a.id)).toMatchObject({ status: "acted", cardId: card!.id });
  });
});

describe("Activity", () => {
  it("lists chat orders, with fromWatch and a plain line", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    await answer("alice", a.id, { kind: "text", text: "sell 50%" });
    const ok = await send("alice", "POST", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.006172", alertId: a.id });
    await h.db.db.update(schema.chatOrders).set({ status: "done", txId: `0x${"1".padStart(64, "0")}` }).where(eq(schema.chatOrders.id, ok.json().order.id));
    await h.db.db.insert(schema.chatOrders).values({ ownerAccountId: alice.accountId, side: "buy", tokenId: TOKEN, tokenSymbol: "tAAPL", amount: "0.001", status: "done" });
    const res = await send("alice", "GET", "/activity?range=24h");
    const rows = res.json().chatOrders as { amount: string; fromWatch: boolean; line: string }[];
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.amount === "0.006172")).toMatchObject({ fromWatch: true, line: "Sold 0.006172 tAAPL, from a Watch alert." });
    expect(rows.find((r) => r.amount === "0.001")).toMatchObject({ fromWatch: false, line: "Bought tAAPL with 0.001 ETH." });
  });
});
