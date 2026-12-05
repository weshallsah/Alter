import Anthropic from "@anthropic-ai/sdk";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Extraction } from "./compile.js";
import type { BetaMessage, ChatModel, ChatTurnRequest } from "./llm/chat.js";
import { MAX_ROUNDS } from "./routes/chat.js";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness, type TestAccount } from "./test/helpers.js";

/** One recorded model turn: the blocks the model returned and why it stopped. */
type Recorded = { content: BetaMessage["content"]; stop_reason: BetaMessage["stop_reason"] } | Error;

const text = (t: string) => ({ type: "text", text: t, citations: null }) as BetaMessage["content"][number];
const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input }) as BetaMessage["content"][number];

/** The model boundary, replaced by recorded responses. Records every request it was sent. */
class RecordedModel implements ChatModel {
  script: Recorded[] = [];
  requests: ChatTurnRequest[] = [];
  /** When set, every turn after the script runs out asks for this tool again. */
  loop?: Recorded;
  async turn(req: ChatTurnRequest, onText: (d: string) => void): Promise<BetaMessage> {
    this.requests.push(structuredClone({ ...req, signal: undefined }));
    const next = this.script.shift() ?? this.loop;
    if (!next) throw new Error("recorded model ran out of turns");
    if (next instanceof Error) throw next;
    for (const b of next.content) if (b.type === "text") for (const word of b.text.split(/(?<= )/)) onText(word);
    return { id: "msg_rec", type: "message", role: "assistant", model: "claude-opus-5-5", content: next.content, stop_reason: next.stop_reason } as BetaMessage;
  }
}

interface Event {
  event: string;
  data: any;
}
const parseSse = (body: string): Event[] =>
  body
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => {
      const event = /^event: (.*)$/m.exec(chunk)![1]!;
      return { event, data: JSON.parse(/^data: (.*)$/m.exec(chunk)![1]!) };
    });
const tools = (events: Event[], name: string) => events.filter((e) => e.event === "tool" && e.data.name === name).map((e) => e.data.payload);
const textOf = (events: Event[]) => events.filter((e) => e.event === "text").map((e) => e.data.delta).join("");
/** Every tool result the model was shown, across all requests. */
const toolResults = (m: RecordedModel) =>
  m.requests.flatMap((r) => r.messages.flatMap((msg) => (Array.isArray(msg.content) ? msg.content : []).filter((b: any) => b.type === "tool_result")));

const RULE = "buy SAUCE when it drops 8% in a day, 2 HBAR, at most twice a week";
const extraction: Extraction = {
  isTradingRule: true,
  token: "SAUCE",
  action: "buy",
  direction: "fall",
  percent: 8,
  windowMinutes: 1440,
  sizeHbar: 2,
  sellPercent: null,
  sizeInOtherUnit: null,
  cooldownMinutes: 5040,
  maxExposurePercent: null,
  quotes: { token: "SAUCE", move: "drops 8%", window: "in a day", size: "2 HBAR", cooldown: "at most twice a week", exposure: null },
};

const alice = testAccount("0.0.8101", "ED25519");
const bob = testAccount("0.0.8102", "ECDSA");
const model = new RecordedModel();
let h: Harness;
const seeded: Record<string, { cookie: string; card: string; decision: number; vault: string; vaultAddress: string }> = {};

async function seed(account: TestAccount, label: string) {
  const vault = await giveVault(h, account);
  h.chain.allow(vault.address, TOKEN);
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
    .values({
      intentId: intent!.id,
      verdict: "refuse",
      checks: [{ name: "per_trade_limit", pass: false, detail: "3 HBAR is over the 2 HBAR limit" }],
      failedCheck: "per_trade_limit",
      charterHash: `hash-${label}`,
      explanation: `refused for ${label}`,
    })
    .returning();
  return { cookie: await signIn(h.app, account), card: card!.id, decision: decision!.id, vault: vault.contractId, vaultAddress: vault.address };
}

beforeAll(async () => {
  h = await harness([alice, bob], { chat: model, extract: async () => extraction });
  seeded.alice = await seed(alice, "alice");
  seeded.bob = await seed(bob, "bob");
});
afterAll(() => h.close());
beforeEach(() => {
  model.script = [];
  model.requests = [];
  model.loop = undefined;
});

async function chat(who: "alice" | "bob", content: string) {
  const res = await h.app.inject({
    method: "POST",
    url: "/chat",
    headers: { cookie: seeded[who]!.cookie },
    payload: { messages: [{ role: "user", content }] },
  });
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
  return parseSse(res.body);
}

describe("POST /chat", () => {
  it("teach: the rule becomes a card preview with its assumptions, and nothing is saved", async () => {
    model.script = [
      { content: [use("t1", "compile_card", { text: RULE })], stop_reason: "tool_use" },
      { content: [text("Here is the card. Nothing is saved until you arm it.")], stop_reason: "end_turn" },
    ];
    const before = await h.db.db.select().from(schema.cards);
    const events = await chat("alice", RULE);

    expect(tools(events, "step")).toEqual([{ tool: "compile_card", label: "Writing the card" }]);
    const [preview] = tools(events, "card_preview");
    expect(preview.status).toBe("ok");
    expect(preview.card.action).toEqual({ tokenOut: TOKEN, sizeAmount: 2 });
    expect(preview.card.conditions).toMatchObject({ priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 50 });
    expect(preview.assumptions).toEqual(["You gave no exposure limit, so the card stops once the token is 50% of the wallet."]);
    expect(textOf(events)).toBe("Here is the card. Nothing is saved until you arm it.");
    expect(events.at(-1)).toEqual({ event: "done", data: { stopReason: "end_turn" } });
    expect(await h.db.db.select().from(schema.cards)).toHaveLength(before.length);
  });

  it("teach: a missing size comes back to the model as a question, with no preview", async () => {
    model.script = [
      { content: [use("t1", "compile_card", { text: "buy SAUCE when it drops 8% in a day" })], stop_reason: "tool_use" },
      { content: [text("How many HBAR should each buy spend?")], stop_reason: "end_turn" },
    ];
    const original = extraction.sizeHbar;
    extraction.sizeHbar = null;
    try {
      const events = await chat("alice", "buy SAUCE when it drops 8% in a day");
      expect(tools(events, "card_preview")).toEqual([]);
      const [result] = toolResults(model) as any[];
      expect(JSON.parse(result.content)).toEqual({ status: "questions", questions: ["How many HBAR should each trade spend?"] });
    } finally {
      extraction.sizeHbar = original;
    }
  });

  it("ask: tool results carry refs, and sources arrive for every row the model saw", async () => {
    const a = seeded.alice!;
    model.script = [
      {
        content: [use("t1", "read_decisions", { range: "7d", card_id: null }), use("t2", "read_charter", {})],
        stop_reason: "tool_use",
      },
      { content: [text(`It refused one buy [[decision:${a.decision}]] because 3 HBAR is over your 2 HBAR limit [[charter:v1]].`)], stop_reason: "end_turn" },
    ];
    const events = await chat("alice", "why didn't you buy yesterday's dip?");

    const sources = tools(events, "answer_sources").flat();
    expect(sources).toContainEqual(expect.objectContaining({ ref: `decision:${a.decision}`, kind: "decision", id: String(a.decision) }));
    expect(sources.find((s: any) => s.kind === "decision").label).toMatch(/^Refused · /);
    expect(sources).toContainEqual({ ref: "charter:v1", kind: "charter", id: "1", url: "/charter", label: "Charter v1" });

    const results = toolResults(model) as any[];
    expect(results.map((r) => r.tool_use_id)).toEqual(["t1", "t2"]);
    const decisions = JSON.parse(results[0].content);
    expect(decisions.decisions[0]).toMatchObject({ ref: `decision:${a.decision}`, verdict: "refuse", refusedBy: "per_trade_limit", amountHbar: 3 });
    expect(JSON.parse(results[1].content)).toMatchObject({ ref: "charter:v1", perTradeLimitHbar: 2, dailyCapHbar: 10 });
    expect(textOf(events)).toContain(`[[decision:${a.decision}]]`);
    expect(model.requests[0]!.system[0]!.text).toMatch(/answer|tool result/i);
  });

  it("ask: the range keeps only decisions inside it, and an empty range says so", async () => {
    const [card] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, seeded.alice!.card));
    const [intent] = await h.db.db
      .insert(schema.intents)
      .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 1, expectedSlippageBps: 50, hash: "ih-old", reason: "old" })
      .returning();
    const [old] = await h.db.db
      .insert(schema.decisions)
      .values({ intentId: intent!.id, verdict: "allow", checks: [], charterHash: "hash-alice", explanation: "old one", createdAt: new Date(Date.now() - 3 * 86_400_000) })
      .returning();
    model.script = [
      { content: [use("t1", "read_decisions", { range: "24h", card_id: null }), use("t2", "read_decisions", { range: "7d", card_id: null })], stop_reason: "tool_use" },
      { content: [text("One today, two this week.")], stop_reason: "end_turn" },
    ];
    await chat("alice", "what did you do today, and this week?");
    const [day, week] = (toolResults(model) as any[]).map((r) => JSON.parse(r.content));
    expect(day.decisions.map((d: any) => d.ref)).toEqual([`decision:${seeded.alice!.decision}`]);
    expect(week.decisions.map((d: any) => d.ref)).toEqual([`decision:${old!.id}`, `decision:${seeded.alice!.decision}`]);

    model.script = [
      { content: [use("t1", "read_decisions", { range: "24h", card_id: "00000000-0000-4000-8000-000000000000" })], stop_reason: "tool_use" },
      { content: [text("I have no record of that.")], stop_reason: "end_turn" },
    ];
    model.requests = [];
    const events = await chat("alice", "what did that card do today?");
    expect(JSON.parse((toolResults(model) as any[])[0].content)).toMatchObject({ count: 0, decisions: [] });
    expect(tools(events, "answer_sources")).toEqual([]);
  });

  it("ask: the replay of the owner's own card comes from their history, with a source", async () => {
    const a = seeded.alice!;
    model.script = [
      { content: [use("r1", "read_replay", { card_id: a.card })], stop_reason: "tool_use" },
      { content: [text("It would have fired.")], stop_reason: "end_turn" },
    ];
    const events = await chat("alice", "how would the SAUCE card have done?");
    const replay = JSON.parse((toolResults(model) as any[])[0].content);
    expect(replay.ref).toBe(`replay:${a.card}`);
    expect(replay.realBuys).toBe(8);
    expect(replay.wouldHaveFired).toBeGreaterThan(0);
    expect(replay.matchedARealBuy + replay.missedRealBuys).toBe(8);
    expect(JSON.stringify(replay)).not.toMatch(/profit|loss/i);
    expect(tools(events, "answer_sources").flat()).toContainEqual(expect.objectContaining({ ref: `replay:${a.card}`, url: `/habits#card-${a.card}` }));
  });

  it("command: pause, limits, card pause, withdraw and deposit become exact calls for the wallet", async () => {
    const a = seeded.alice!;
    model.script = [
      {
        content: [
          use("c1", "prepare_command", { kind: "pause_agent", card_id: null, token_id: null, amount_hbar: null, per_trade_hbar: null, daily_cap_hbar: null }),
          use("c2", "prepare_command", { kind: "set_limits", card_id: null, token_id: null, amount_hbar: null, per_trade_hbar: null, daily_cap_hbar: 5 }),
          use("c3", "prepare_command", { kind: "pause_card", card_id: a.card, token_id: null, amount_hbar: null, per_trade_hbar: null, daily_cap_hbar: null }),
          use("c4", "prepare_command", { kind: "withdraw", card_id: null, token_id: null, amount_hbar: 2, per_trade_hbar: null, daily_cap_hbar: null }),
          use("c5", "prepare_command", { kind: "deposit", card_id: null, token_id: null, amount_hbar: 1.5, per_trade_hbar: null, daily_cap_hbar: null }),
        ],
        stop_reason: "tool_use",
      },
      { content: [text("Review each one below and sign in your wallet.")], stop_reason: "end_turn" },
    ];
    const events = await chat("alice", "pause everything, cap me at 5 a day, pause the SAUCE card, withdraw 2 and put back 1.5");
    const commands = tools(events, "command");
    const byKind = Object.fromEntries(commands.map((c: any) => [c.kind, c]));

    expect(byKind.pause_agent.calls).toEqual([
      { contractId: a.vault, fn: "setPaused", args: [true], gas: 60_000, label: "Pause your vault: the agent cannot trade until you resume it" },
    ]);
    expect(byKind.set_limits.calls).toEqual([expect.objectContaining({ contractId: a.vault, fn: "setLimits", args: ["200000000", "500000000"] })]);
    expect(byKind.set_limits.confirm).toEqual({ path: "/charter", body: expect.objectContaining({ maxTradeAmount: 2, dailyCapAmount: 5, allowedTokens: [TOKEN] }) });
    expect(byKind.pause_card).toEqual({
      kind: "pause_card",
      summary: "Pause the SAUCE card",
      calls: [],
      action: { method: "PATCH", path: `/cards/${a.card}/status`, body: { status: "paused" } },
    });
    expect(byKind.withdraw.calls).toEqual([expect.objectContaining({ fn: "withdraw", args: ["200000000"], contractId: a.vault })]);
    expect(byKind.deposit.calls).toEqual([expect.objectContaining({ fn: "deposit", args: [], payableHbar: "1.5", contractId: a.vault })]);

    // Nothing was written: the card is still armed and the Charter still v1.
    const [card] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, a.card));
    expect(card!.status).toBe("armed");
    const charters = await h.db.db.select().from(schema.charters);
    expect(charters.filter((c) => c.ownerAccountId === alice.accountId)).toHaveLength(1);
    for (const r of toolResults(model) as any[]) expect(JSON.parse(r.content).note).toMatch(/Nothing has changed yet/);
  });

  it("command: a withdraw over the balance is refused to the model, with no command", async () => {
    model.script = [
      { content: [use("c1", "prepare_command", { kind: "withdraw", card_id: null, token_id: null, amount_hbar: 500, per_trade_hbar: null, daily_cap_hbar: null })], stop_reason: "tool_use" },
      { content: [text("Your vault holds less than that.")], stop_reason: "end_turn" },
    ];
    const events = await chat("alice", "withdraw 500 HBAR");
    expect(tools(events, "command")).toEqual([]);
    const [r] = toolResults(model) as any[];
    expect(r.is_error).toBe(true);
    expect(JSON.parse(r.content).error).toMatch(/holds 15 HBAR/);
  });

  it("scoping: alice's tools never see bob's rows, and cannot command bob's card", async () => {
    const a = seeded.alice!;
    const b = seeded.bob!;
    model.script = [
      {
        content: [
          use("s1", "read_cards", {}),
          use("s2", "read_decisions", { range: "all", card_id: null }),
          use("s3", "read_charter", {}),
          use("s4", "read_vault", {}),
          use("s5", "read_replay", { card_id: b.card }),
          use("s6", "prepare_command", { kind: "arm_card", card_id: b.card, token_id: null, amount_hbar: null, per_trade_hbar: null, daily_cap_hbar: null }),
          use("s7", "read_decisions", { range: "all", card_id: b.card }),
        ],
        stop_reason: "tool_use",
      },
      { content: [text("Done reading.")], stop_reason: "end_turn" },
    ];
    const events = await chat("alice", "show me everything");
    const all = JSON.stringify(toolResults(model));
    expect(all).toContain(a.card);
    expect(all).toContain(`decision:${a.decision}`);
    expect(all).toContain(a.vault);
    expect(all).toContain("charter:v1");
    for (const leak of [`decision:${b.decision}`, b.vault, "card of bob", "refused for bob"]) expect(all).not.toContain(leak);

    const results = toolResults(model) as any[];
    expect(results[4].is_error).toBe(true);
    expect(results[5].is_error).toBe(true);
    expect(JSON.parse(results[6].content).count).toBe(0);
    expect(tools(events, "command")).toEqual([]);
    const refs = tools(events, "answer_sources").flat().map((s: any) => s.ref);
    expect(refs).toContain(`card:${a.card}`);
    expect(refs).not.toContain(`card:${b.card}`);
    expect(refs).not.toContain(`decision:${b.decision}`);
  });

  it("caps the tool loop and ends with a plain error", async () => {
    model.loop = { content: [use("l", "read_cards", {})], stop_reason: "tool_use" };
    const events = await chat("alice", "keep going");
    expect(model.requests).toHaveLength(MAX_ROUNDS);
    expect(events.at(-1)).toEqual({ event: "error", data: { error: "That needed more steps than I take for one answer. Try asking something narrower." } });
    expect(events.some((e) => e.event === "done")).toBe(false);
    for (const r of model.requests) expect(r.maxTokens).toBe(8000);
  });

  it("a model failure ends the stream with a clean error event", async () => {
    model.script = [new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers())];
    const events = await chat("alice", "hi");
    expect(events).toEqual([{ event: "error", data: { error: "Alter is getting too many questions right now. Try again in a minute." } }]);
  });

  it("an unknown tool or bad input goes back to the model as an error result", async () => {
    model.script = [
      { content: [use("x1", "sign_transaction", {}), use("x2", "read_replay", {})], stop_reason: "tool_use" },
      { content: [text("I can't do that.")], stop_reason: "end_turn" },
    ];
    await chat("alice", "sign it for me");
    const [unknown, bad] = toolResults(model) as any[];
    expect(unknown.is_error).toBe(true);
    expect(JSON.parse(unknown.content).error).toMatch(/no tool named sign_transaction/);
    expect(bad.is_error).toBe(true);
    expect(JSON.parse(bad.content).error).toMatch(/Invalid input/);
  });

  it("sends only plain-text history and keeps the turns alternating", async () => {
    model.script = [{ content: [text("Hello.")], stop_reason: "end_turn" }];
    const res = await h.app.inject({
      method: "POST",
      url: "/chat",
      headers: { cookie: seeded.alice!.cookie },
      payload: {
        messages: [
          { role: "assistant", content: "stray greeting" },
          { role: "user", content: "one" },
          { role: "user", content: "two" },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(model.requests[0]!.messages).toEqual([{ role: "user", content: "one\n\ntwo" }]);
  });
});

describe("chat without a model key or a session", () => {
  let bare: Harness;
  let cookie: string;
  const carol = testAccount("0.0.8103");
  beforeAll(async () => {
    bare = await harness([carol]);
    cookie = await signIn(bare.app, carol);
  });
  afterAll(() => bare.close());

  it("answers 503 with plain words when no key is set", async () => {
    const res = await bare.app.inject({ method: "POST", url: "/chat", headers: { cookie }, payload: { messages: [{ role: "user", content: "hi" }] } });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: "Chat needs a model key on this server." });
    expect((await bare.app.inject({ method: "GET", url: "/chat", headers: { cookie } })).json()).toEqual({ ready: false });
  });

  it("answers 401 without a session and 400 for a bad body", async () => {
    expect((await bare.app.inject({ method: "POST", url: "/chat", payload: { messages: [{ role: "user", content: "hi" }] } })).statusCode).toBe(401);
    const bad = await bare.app.inject({ method: "POST", url: "/chat", headers: { cookie }, payload: { messages: [{ role: "assistant", content: "hi" }] } });
    expect(bad.statusCode).toBe(400);
  });

  it("reports ready when a model is wired in", async () => {
    expect((await h.app.inject({ method: "GET", url: "/chat", headers: { cookie: seeded.alice!.cookie } })).json()).toEqual({ ready: true });
  });
});
