import { describe, expect, it } from "vitest";
import { setupLimits } from "../../../components/arm/vault-steps";
import { readAmount, replayLine, tradingWord } from "./blocks/model";
import { reduceEvent } from "./chat-events";
import { blockFromPayload, blockNote, loadHistory, toWire, type BlockPayload, type ChatEvent, type ChatMessage } from "./chat-lib";

const reply = (m: Partial<ChatMessage> = {}): ChatMessage => ({ id: "r", role: "assistant", text: "", blocks: [], sources: {}, status: "streaming", ...m });
let n = 0;
const id = () => `b${++n}`;
const run = (events: ChatEvent[], start = reply()) => events.reduce((m, e) => reduceEvent(m, e, id), start);
const block = (payload: BlockPayload): ChatEvent => ({ event: "tool", data: { name: "block", payload } });

const PREFILL = {
  card: {
    sourceText: "buy SAUCE when it drops 8% in a day",
    conditions: { priceChangePct: -8, windowMin: 1440, minMinutesSinceLastTrade: 5040, maxExposurePct: 50 },
    action: { tokenOut: "0x0000000000000000000000000000000000120f46", sizeAmount: 2 },
  },
  sentence: "When SAUCE falls 8% or more within 1 day, buy SAUCE with 2 ETH.",
  tokenSymbol: "SAUCE",
  assumptions: [],
};

describe("use-chat turns the stream into blocks", () => {
  it("opens one block per block event, in order, and clears the step", () => {
    n = 0;
    const m = run([
      { event: "tool", data: { name: "step", payload: { tool: "show_make_card", label: "Writing the card" } } },
      block({ kind: "make_card", prefill: null, questions: [] }),
      block({ kind: "funds", direction: "deposit", amountEth: 1 }),
      block({ kind: "vault_setup", reason: "deposit", amountEth: 1, perTradeEth: null, dailyCapEth: null }),
      block({ kind: "habits", account: "0x0000000000000000000000000000000000000007", own: true, tradeCount: 8, habits: [] }),
      block({ kind: "approvals" }),
      block({ kind: "charter" }),
      block({ kind: "vault" }),
      block({ kind: "suggestions", items: ["Find my habits", "Make a card", "Deposit", "Show my vault", "Fifth"] }),
      { event: "text", data: { delta: "Set it up below." } },
      { event: "done", data: { stopReason: "end_turn" } },
    ]);
    expect(m.step).toBeUndefined();
    expect(m.status).toBe("done");
    expect(m.text).toBe("Set it up below.");
    expect(m.blocks.map((b) => b.type)).toEqual(["make_card", "funds", "vault_setup", "habits", "approvals", "charter", "vault", "suggestions"]);
    expect(m.blocks[1]).toEqual({ type: "funds", id: "b2", direction: "deposit", amount: 1 });
    expect(m.blocks[2]).toEqual({ type: "vault_setup", id: "b3", reason: "deposit", amount: 1, perTrade: null, daily: null });
    expect(m.blocks[7]).toMatchObject({ type: "suggestions", items: ["Find my habits", "Make a card", "Deposit", "Show my vault"] });
  });

  it("an older server's card preview opens the same make-card form; questions open nothing", () => {
    const m = run([
      { event: "tool", data: { name: "card_preview", payload: { status: "ok", ...PREFILL } } },
      { event: "tool", data: { name: "card_preview", payload: { status: "questions", questions: ["How much?"] } } },
    ]);
    expect(m.blocks).toHaveLength(1);
    expect(m.blocks[0]).toMatchObject({ type: "make_card", prefill: PREFILL, questions: [] });
  });

  it("keeps sources by ref, commands as review blocks, and an error ends the answer", () => {
    const m = run([
      { event: "tool", data: { name: "answer_sources", payload: [{ ref: "vault:0x0000000000000000000000000000000000000009", kind: "vault", id: "0x0000000000000000000000000000000000000009", label: "Your vault", facts: [], txId: null }] } },
      { event: "tool", data: { name: "command", payload: { kind: "pause_agent", summary: "Pause your vault", calls: [] } } },
      { event: "error", data: { error: "boom" } },
    ]);
    expect(Object.keys(m.sources)).toEqual(["vault:0x0000000000000000000000000000000000000009"]);
    expect(m.blocks[0]).toMatchObject({ type: "command", command: { summary: "Pause your vault" } });
    expect(m.status).toBe("error");
  });
});

describe("blocks in the model's history", () => {
  it("says what each block showed and what the owner did in it", () => {
    expect(blockNote({ ...blockFromPayload({ kind: "make_card", prefill: PREFILL, questions: [] }, "x"), armed: { cardId: "c" } } as never)).toBe(
      `(Showed the card form: ${PREFILL.sentence}. The owner armed it.)`,
    );
    expect(blockNote(blockFromPayload({ kind: "make_card", prefill: null, questions: [] }, "x"))).toBe("(Showed the card form with default numbers. Not armed yet.)");
    expect(blockNote({ type: "funds", id: "x", direction: "deposit", amount: 1, done: { txIds: ["t"], amount: "1" } })).toBe(
      "(Showed a deposit block for 1 ETH. The owner signed a deposit of 1 ETH.)",
    );
    expect(blockNote({ type: "vault_setup", id: "x", reason: "deposit", amount: 1, perTrade: null, daily: null })).toBe(
      "(Showed the vault setup, then a deposit of 1 ETH. Not set up yet.)",
    );
    expect(blockNote({ type: "suggestions", id: "x", items: ["A", "B"], picked: "A" })).toBe('(Offered: A · B. The owner picked "A".)');
    const wire = toWire([reply({ status: "done", text: "Here.", blocks: [{ type: "vault", id: "v" }] })]);
    expect(wire).toEqual([{ role: "assistant", content: "Here.\n\n(Showed the vault.)" }]);
  });

  it("a saved draft card from before comes back as the make-card form", () => {
    const saved = [reply({ status: "done", blocks: [{ type: "card", id: "c1", result: { status: "ok", ...PREFILL }, armed: { cardId: "k", txIds: [] } } as never] })];
    const [m] = loadHistory(JSON.stringify(saved));
    expect(m!.blocks).toEqual([{ type: "make_card", id: "c1", prefill: PREFILL, questions: [], armed: { cardId: "k" } }]);
  });
});

describe("block helpers", () => {
  it("reads a typed amount, empty as nothing, and stops a withdraw at the balance", () => {
    expect(readAmount("", null)).toBeNull();
    expect(readAmount("1.5", null)).toEqual({ eth: "1.5", value: 1.5 });
    expect(readAmount("abc", null)).toEqual({ error: "Use a plain number, like 0.01 or 0.5." });
    expect(readAmount("20", 15)).toEqual({ error: "The vault holds 15 ETH." });
    expect(readAmount("15", 15)).toEqual({ eth: "15", value: 15 });
  });

  it("says the replay in counts only", () => {
    expect(replayLine(null)).toMatch(/No replay/);
    expect(replayLine({ fired: 9, coincided: 7, extra: 2, missed: 1, realTrades: 8, toleranceMin: 2, fires: [] })).toBe(
      "Replayed, it would have fired 9 times, 7 with your own 8 buys.",
    );
    expect(replayLine({ fired: 1, coincided: 0, extra: 1, missed: 0, realTrades: 0, toleranceMin: 2, fires: [] })).toBe("Replayed, it would have fired 1 time.");
  });

  it("names the vault's trading state", () => {
    expect(tradingWord({ paused: true, agent: null })).toBe("Paused");
    expect(tradingWord({ paused: false, agent: null })).toBe("No agent key");
    expect(tradingWord({ paused: false, agent: { address: "0x", accountId: null, url: null, isWorkerAgent: true } })).toBe("Live");
  });

  it("fills the limits the owner did not give, never a cap under the per-trade limit", () => {
    expect(setupLimits(null, null)).toEqual({ perTrade: "0.001", daily: "0.003" });
    expect(setupLimits(1, 4)).toEqual({ perTrade: "1", daily: "4" });
    expect(setupLimits(5, 2)).toEqual({ perTrade: "5", daily: "5" });
    expect(setupLimits(1.5, null)).toEqual({ perTrade: "1.5", daily: "4.5" });
    expect(setupLimits(null, 1)).toEqual({ perTrade: "0.001", daily: "1" });
  });
});
