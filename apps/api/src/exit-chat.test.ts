// Acceptance tests, docs/exits/contract.md §9 stage 6 (apps/api exit-chat): §5 show_exit_plan and the prompt lines.
// Chat and /exits on one bare Fastify with fake exitSources (test/exit-app.ts). Red until stage 6.
import type { ExitVaultEvent } from "@alter/core";
import { schema } from "@alter/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BetaMessage, ChatModel, ChatTurnRequest } from "./llm/chat.js";
import { SYSTEM_PROMPT, TOOLS } from "./routes/chat.js";
import { addCharter, addExitCard, addVault, exitApp, type ExitApp } from "./test/exit-app.js";
import { signIn, testAccount, TOKEN, tokenAddr } from "./test/helpers.js";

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

interface Event {
  event: string;
  data: any;
}
const parseSse = (body: string): Event[] =>
  body
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => ({ event: /^event: (.*)$/m.exec(chunk)![1]!, data: JSON.parse(/^data: (.*)$/m.exec(chunk)![1]!) }));
const tools = (events: Event[], name: string) => events.filter((e) => e.event === "tool" && e.data.name === name).map((e) => e.data.payload);
const toolResults = (m: RecordedModel) =>
  m.requests.flatMap((r) => r.messages.flatMap((msg) => (Array.isArray(msg.content) ? msg.content : []).filter((b: any) => b.type === "tool_result")));

const TSLA = tokenAddr(0xb0b);
const alice = testAccount("exit-chat-alice");
const model = new RecordedModel();
let x: ExitApp;
let cookie: string;

const buy = (token: string): ExitVaultEvent => ({ kind: "swapped", blockNumber: 1n, logIndex: 0, txHash: `0x${"1".padStart(64, "0")}`, tokenOut: token, amountIn: 10n ** 18n, amountOut: 1000n });

beforeEach(async () => {
  model.script = [];
  model.requests = [];
  x = await exitApp({ chat: model }, { exits: true, chat: true });
  cookie = await signIn(x.app, alice);
  const vault = await addVault(x, alice);
  await addCharter(x, alice.accountId);
  // tAAPL and tTSLA held, S-PLAN numbers (§8).
  x.world.events.set(vault, [buy(TOKEN), { ...buy(TSLA), logIndex: 1 }]);
  x.world.balances.set(vault, new Map([[TOKEN, 1000n], [TSLA, 1000n]]));
  x.world.pools.set(TOKEN, { ethReserve: 100, tokenReserve: 100_000, symbol: "tAAPL", decimals: 0 });
  x.world.pools.set(TSLA, { ethReserve: 100, tokenReserve: 100_000, symbol: "tTSLA", decimals: 0 });
});
afterEach(() => x.close());

async function chat(content: string) {
  const res = await x.app.inject({ method: "POST", url: "/chat", headers: { cookie }, payload: { messages: [{ role: "user", content }] } });
  expect(res.statusCode).toBe(200);
  return parseSse(res.body);
}
const rowCounts = async () => ({
  cards: (await x.db.db.select().from(schema.cards)).length,
  intents: (await x.db.db.select().from(schema.intents)).length,
  decisions: (await x.db.db.select().from(schema.decisions)).length,
});

describe("show_exit_plan", () => {
  it("show_exit_plan emits 1 exit_plan block and writes 0 rows", async () => {
    const before = await rowCounts();
    model.script = [
      { content: [use("e1", "show_exit_plan", { token: null })], stop_reason: "tool_use" },
      { content: [text("Each stock has a take profit 4% above and a stop loss 6% below what you paid.")], stop_reason: "end_turn" },
    ];
    const events = await chat("when should I sell?");
    const blocks = tools(events, "block").filter((b: { kind: string }) => b.kind === "exit_plan");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].plans.map((p: { tokenSymbol: string }) => p.tokenSymbol).sort()).toEqual(["tAAPL", "tTSLA"]);
    expect(await rowCounts()).toEqual(before);
    const [result] = (toolResults(model) as any[]).map((r) => JSON.parse(r.content));
    expect(result).toMatchObject({ shown: "exit_plan", none: [] });
    expect(result.note).toMatch(/ Use only these numbers\. Never call them a forecast\.$/);
    expect(result.plans[0]).toEqual({
      tokenSymbol: expect.any(String),
      avgCostEth: expect.any(Number),
      basis: "default",
      legs: [
        { leg: "stop_loss", linePct: -6, sellPct: 25, pastLine: false, asks: false },
        { leg: "take_profit", linePct: 4, sellPct: 25, pastLine: false, asks: false },
      ],
      notes: expect.any(Array),
    });
    expect(tools(events, "step")).toContainEqual({ tool: "show_exit_plan", label: "Working out when to sell" });
  });

  it("show_exit_plan filters by symbol, case ignored", async () => {
    model.script = [
      { content: [use("e2", "show_exit_plan", { token: "taapl" })], stop_reason: "tool_use" },
      { content: [text("ok")], stop_reason: "end_turn" },
    ];
    const events = await chat("when should I sell tAAPL?");
    const [block] = tools(events, "block").filter((b: { kind: string }) => b.kind === "exit_plan");
    expect(block.plans.map((p: { tokenId: string }) => p.tokenId)).toEqual([TOKEN]);
    // By address too.
    model.script = [
      { content: [use("e3", "show_exit_plan", { token: TSLA })], stop_reason: "tool_use" },
      { content: [text("ok")], stop_reason: "end_turn" },
    ];
    const byId = await chat("when should I sell it?");
    expect(tools(byId, "block").filter((b: { kind: string }) => b.kind === "exit_plan")[0].plans.map((p: { tokenId: string }) => p.tokenId)).toEqual([TSLA]);
  });

  it("no plan → no block, note asks for one sentence from none", async () => {
    model.script = [
      { content: [use("e4", "show_exit_plan", { token: "tNVDA" })], stop_reason: "tool_use" },
      { content: [text("You hold no tNVDA.")], stop_reason: "end_turn" },
    ];
    const events = await chat("when should I sell tNVDA?");
    expect(tools(events, "block").filter((b: { kind: string }) => b.kind === "exit_plan")).toEqual([]);
    const [result] = (toolResults(model) as any[]).map((r) => JSON.parse(r.content));
    expect(result).toMatchObject({ shown: "exit_plan", plans: [] });
    expect(result.note).toBe("No exit plan: say why in one sentence from `none`, or that the owner holds no tNVDA.");
  });
});

describe("read tools on exit cards (§5)", () => {
  it("read_replay on an exit card returns replay null with its note, never throws", async () => {
    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit");
    model.script = [
      { content: [use("r1", "read_replay", { card_id: tp.id })], stop_reason: "tool_use" },
      { content: [text("An exit card has no replay.")], stop_reason: "end_turn" },
    ];
    await chat("replay my take profit card");
    const [r] = toolResults(model) as any[];
    expect(r.is_error ?? false).toBe(false);
    expect(JSON.parse(r.content)).toEqual({ card_id: tp.id, replay: null, note: "An exit card has no replay: it sells against what you paid." });
  });

  it("read_cards gives a cost card costLinePct and trigger, and no window fields", async () => {
    const sl = await addExitCard(x, alice.accountId, TOKEN, "stop_loss");
    model.script = [
      { content: [use("c1", "read_cards", {})], stop_reason: "tool_use" },
      { content: [text("ok")], stop_reason: "end_turn" },
    ];
    await chat("what cards do I have?");
    const [r] = toolResults(model) as any[];
    const entry = JSON.parse(r.content).cards.find((c: { id: string }) => c.id === sl.id);
    expect(entry).toMatchObject({ costLinePct: -6, trigger: "against what you paid", side: "sell", sellPctOfHolding: 25 });
    expect(entry).not.toHaveProperty("triggerMovePct");
    expect(entry).not.toHaveProperty("windowMinutes");
  });
});

describe("prompt and tool", () => {
  it("system prompt holds the three new lines", () => {
    expect(SYSTEM_PROMPT).toContain(
      "show_coach (what the owner is doing wrong, each with the fix and Apply), show_exit_plan (when to sell each stock the owner holds: take profit and stop loss lines against what they paid, each with Arm, Change numbers and Dismiss), ",
    );
    expect(SYSTEM_PROMPT).toContain(
      '- "When should I sell tAAPL?", "stop loss", "take profit", "exit plan": call show_exit_plan with the stock, or null for every stock held. Say in one sentence what the plan does, using only its numbers; never call them a forecast.',
    );
    expect(SYSTEM_PROMPT).toContain(
      'Never talk about profit, loss, returns or gains, except to repeat an exit plan\'s lines exactly as show_exit_plan gave them ("4% above what you paid"). Alter reports counts and decisions only.',
    );
    expect(SYSTEM_PROMPT).not.toContain("Never talk about profit, loss, returns or gains. Alter reports counts and decisions only.");
  });

  it("show_exit_plan is a tool with a required, nullable token", () => {
    const t = TOOLS.find((tool) => tool.name === "show_exit_plan") as any;
    expect(t).toBeDefined();
    expect(t.description).toBe(
      "Shows when to sell each stock the owner holds: a take profit and a stop loss line against what they paid, from code, each with Arm, Change numbers and Dismiss. Null token: every stock held.",
    );
    expect(t.input_schema.required).toEqual(["token"]);
    expect(t.input_schema.properties.token.type).toEqual(expect.arrayContaining(["string", "null"]));
  });
});
