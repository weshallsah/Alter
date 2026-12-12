import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BetaMessage, ChatModel, ChatTurnRequest } from "./llm/chat.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

// Acceptance tests, docs/watch/contract.md §7 "Watch mode" and §12 (api watch-fallback), green at stage 8.
// The free-text fallback: an answer the parser can't read goes to the chat model in Watch mode. Its show_trade and
// show_make_card calls prepare through the same alertId-scoped path as /answer, emit one `watch_prepared` block,
// write nothing but watch_alerts.prepared, and the owner's confirm then goes through /trade/orders or POST /cards.

type Recorded = { content: BetaMessage["content"]; stop_reason: BetaMessage["stop_reason"] };
const text = (t: string) => ({ type: "text", text: t, citations: null }) as BetaMessage["content"][number];
const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input }) as BetaMessage["content"][number];
class RecordedModel implements ChatModel {
  script: Recorded[] = [];
  requests: ChatTurnRequest[] = [];
  async turn(req: ChatTurnRequest, onText: (d: string) => void): Promise<BetaMessage> {
    this.requests.push(structuredClone({ ...req, signal: undefined }));
    const next = this.script.shift();
    if (!next) throw new Error("recorded model ran out of turns");
    for (const b of next.content) if (b.type === "text") onText(b.text);
    return { id: "msg_rec", type: "message", role: "assistant", model: "claude-opus-5-5", content: next.content, stop_reason: next.stop_reason } as BetaMessage;
  }
}
const parseSse = (body: string) =>
  body
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => ({ event: /^event: (.*)$/m.exec(chunk)![1]!, data: JSON.parse(/^data: (.*)$/m.exec(chunk)![1]!) }));
const blocks = (body: string) => parseSse(body).filter((e) => e.event === "tool" && e.data.name === "block").map((e) => e.data.payload);

const alice = testAccount("t9611");
const bob = testAccount("t9612");
const HOUR = 3_600_000;
const ws = schema as unknown as Record<string, any>;
const model = new RecordedModel();

let h: Harness;
let cookies: Record<string, string>;
let vaults: Record<string, string>;
beforeEach(async () => {
  model.script = [];
  model.requests = [];
  h = await harness([alice, bob], { chat: model });
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
  vaults = {};
  for (const [name, acc] of [["alice", alice], ["bob", bob]] as const) {
    const v = await giveVault(h, acc);
    h.chain.allow(v.address, TOKEN);
    vaults[name] = v.address.toLowerCase();
    await h.db.db.insert(schema.charters).values({ ownerAccountId: acc.accountId, version: 1, hash: `h-${name}`, statement: "test", allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.002, dailyCapAmount: 0.01, maxSlippageBps: 100 });
  }
  await h.db.db.insert(schema.workerStatus).values({ id: 1, lastTickAt: new Date(), detail: { configured: true } }).onConflictDoUpdate({ target: schema.workerStatus.id, set: { lastTickAt: new Date() } });
});
afterEach(() => h.close());

const hold = (who: "alice" | "bob", units: bigint) => h.chain.vaults.get(vaults[who]!)!.tokens.set(TOKEN, units);
const post = (who: string, url: string, payload: object) => h.app.inject({ method: "POST", url, headers: { cookie: cookies[who]! }, payload });
const watchChat = (who: string, alertId: string, said: string) => post(who, "/chat", { messages: [{ role: "user", content: said }], watch: { alertId } });

async function alertFor(owner: string, o: Record<string, unknown> = {}) {
  if (!ws.watchAlerts) throw new Error("not implemented: schema.watchAlerts (contract §3, stage 6; Watch mode stage 8)");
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
      evidence: { pattern: {}, storyIds: [], headlines: [], recordedPubAt: {}, newsUnread: null },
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

describe("Watch-mode show_trade prepares through the agent path and the confirm goes through", () => {
  it("one watch_prepared block with alertId and the exact amount; prepared written; /trade/orders then accepts that amount", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    model.script = [
      { content: [use("t1", "show_trade", { side: "sell", token: "tAAPL", amount: 0.003 })], stop_reason: "tool_use" },
      { content: [text("Confirm below to sell 0.003 tAAPL.")], stop_reason: "end_turn" },
    ];
    const res = await watchChat("alice", a.id, "get rid of 0.003 of it");
    expect(res.statusCode).toBe(200);
    const shown = blocks(res.body);
    // Never a plain trade block (TradeBlock has an amount field and an owner-sign path).
    expect(shown.filter((b: any) => b.kind === "trade")).toEqual([]);
    expect(shown).toEqual([
      {
        kind: "watch_prepared",
        alertId: a.id,
        tokenSymbol: "tAAPL",
        reply: { prepared: expect.objectContaining({ kind: "trade", agent: { can: true }, block: { kind: "trade", side: "sell", tokenId: TOKEN, tokenSymbol: "tAAPL", amount: "0.003", alertId: a.id } }) },
      },
    ]);
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: { side: "sell", amount: "0.003" } });
    expect(await counts()).toEqual({ orders: 0, cards: 0 });

    const ok = await post("alice", "/trade/orders", { side: "sell", tokenId: TOKEN, amount: "0.003", alertId: a.id });
    expect(ok.statusCode).toBe(201);
    const orders = await h.db.db.select().from(schema.chatOrders);
    expect(orders).toHaveLength(1);
    expect(await alertRow(a.id)).toMatchObject({ status: "acted", chatOrderId: orders[0]!.id });
  });

  it("over today's cap: the block carries { refusal: { side, reason, fits } }, nothing is prepared", async () => {
    hold("alice", 40_000n);
    h.chain.setLimits(vaults.alice!, 2_000_000_000_000_000n, 200_000_000_000_000n);
    const a = await alertFor(alice.accountId);
    model.script = [
      { content: [use("t1", "show_trade", { side: "sell", token: "tAAPL", amount: 0.02 })], stop_reason: "tool_use" },
      { content: [text("That is over today's cap.")], stop_reason: "end_turn" },
    ];
    const res = await watchChat("alice", a.id, "dump 0.02 of it");
    const [b] = blocks(res.body);
    expect(b).toMatchObject({ kind: "watch_prepared", alertId: a.id, reply: { refusal: { side: "sell", reason: expect.stringContaining("so Alter can't make this trade for you") } } });
    expect(b.reply.prepared).toBeUndefined();
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: null });
  });

  it("a show_trade for another stock than the alert's is an error result, no block, nothing prepared", async () => {
    hold("alice", 12_345n);
    const a = await alertFor(alice.accountId);
    model.script = [
      { content: [use("t1", "show_trade", { side: "buy", token: "tNVDA", amount: 0.001 })], stop_reason: "tool_use" },
      { content: [text("This alert is about tAAPL.")], stop_reason: "end_turn" },
    ];
    const res = await watchChat("alice", a.id, "buy nvidia instead");
    expect(blocks(res.body)).toEqual([]);
    const result = model.requests[1]!.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((c: any) => c.type === "tool_result");
    expect(result.is_error).toBe(true);
    expect(JSON.parse(result.content).error).toBe("This alert is about tAAPL, not tNVDA.");
    expect((await alertRow(a.id)).prepared).toBeNull();
  });
});

describe("Watch-mode show_make_card prepares a once card; the confirm makes it", () => {
  it("text in the answer grammar → watch_prepared make_card with once; POST /cards then sets once and acts the alert", async () => {
    hold("alice", 40_000n);
    const a = await alertFor(alice.accountId);
    model.script = [
      { content: [use("c1", "show_make_card", { text: "sell 33% if it falls 4% in 1h" })], stop_reason: "tool_use" },
      { content: [text("Confirm the card below.")], stop_reason: "end_turn" },
    ];
    const res = await watchChat("alice", a.id, "sell a third if it tanks another 4% this hour");
    const [b] = blocks(res.body);
    expect(b).toMatchObject({ kind: "watch_prepared", alertId: a.id, reply: { prepared: { kind: "make_card" } } });
    const { prefill, confirmText } = b.reply.prepared;
    expect(confirmText.endsWith("This card runs once: after its first trade it pauses itself.")).toBe(true);
    expect(prefill.conditions).toMatchObject({ priceChangePct: -4, windowMin: 60, maxExposurePct: 0 });
    expect(await counts()).toEqual({ orders: 0, cards: 0 });

    const made = await post("alice", "/cards", { ...prefill, confirmed: true, once: true, alertId: a.id });
    expect(made.statusCode).toBeLessThan(300);
    const [card] = await h.db.db.select().from(schema.cards);
    expect((card as any).once).toBe(true);
    expect(await alertRow(a.id)).toMatchObject({ status: "acted", cardId: card!.id });
  });

  it("text outside the conditional grammar → an error result that says the form, no block", async () => {
    const a = await alertFor(alice.accountId);
    model.script = [
      { content: [use("c1", "show_make_card", { text: "sell when it feels weak" })], stop_reason: "tool_use" },
      { content: [text("Say it with numbers.")], stop_reason: "end_turn" },
    ];
    const res = await watchChat("alice", a.id, "sell when it feels weak");
    expect(blocks(res.body)).toEqual([]);
    const result = model.requests[1]!.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((c: any) => c.type === "tool_result");
    expect(result.is_error).toBe(true);
    expect(JSON.parse(result.content).error).toBe("Say it as: sell N% if it falls N% in N minutes, or buy N eth if it drops N% in N minutes.");
  });
});

describe("Watch mode is owner-scoped and needs a pending alert", () => {
  it("another owner's alertId → 404 before any model call; an answered alert → 409", async () => {
    const b = await alertFor(bob.accountId);
    const res = await watchChat("alice", b.id, "sell 0.001");
    expect(res.statusCode).toBe(404);
    expect(res.json().error ?? res.json().message).toBe("No Watch alert with that ID.");
    expect(model.requests).toHaveLength(0);

    const a = await alertFor(alice.accountId, { status: "ignored", decidedAt: new Date() });
    const again = await watchChat("alice", a.id, "sell 0.001");
    expect(again.statusCode).toBe(409);
    expect(again.json().error ?? again.json().message).toBe("You already answered this alert (ignored).");
    expect(model.requests).toHaveLength(0);
  });
});
