import type { CoachFinding } from "@alter/core";
import type { Call, CardRow, CompileResult, FoundHabit } from "../../../lib/types";

export type CompiledCard = Extract<CompileResult, { status: "ok" }>;

/** Something an answer cites. The model writes [[ref]]; its facts open right under the answer, never a link. */
export interface Source {
  ref: string;
  kind: "card" | "decision" | "charter" | "vault" | "replay" | "coach";
  id: string;
  label: string;
  facts?: { label: string; value: string }[];
  /** A transaction shown as copyable text. */
  txId?: string | null;
}

/** A prepared change: `calls` are signed in the wallet, `action` is a plain api request, `confirm` follows the signatures. */
export interface Command {
  kind: string;
  summary: string;
  calls: Call[];
  action?: { method: "PATCH"; path: string; body: Record<string, unknown> };
  confirm?: { path: string; body: Record<string, unknown> };
}

/** A card waiting for its token to be allowed: the calls to sign, kept so a reopened tray resumes there. */
export interface PendingArm {
  cardId: string;
  calls: Call[];
}

/** The number changes the owner made to a habit before arming it. */
export interface HabitEdit {
  priceChangePct: number;
  sizeAmount: number;
  minMinutesSinceLastTrade: number;
}

export type SetupReason = "deposit" | "limits" | "token" | "charter" | "vault";

/** What the server sends to open a block (the `block` tool event). */
export type BlockPayload =
  | { kind: "make_card"; prefill: Omit<CompiledCard, "status"> | null; questions: string[] }
  | { kind: "habits"; account: string; own: boolean; tradeCount: number; habits: FoundHabit[] }
  | { kind: "funds"; direction: "deposit" | "withdraw"; amountEth: number | null }
  | { kind: "trade"; side: "buy" | "sell"; tokenId: string; tokenSymbol: string; amount: number | null }
  | { kind: "vault_setup"; reason: SetupReason; amountEth: number | null; perTradeEth: number | null; dailyCapEth: number | null }
  | { kind: "approvals" }
  | { kind: "charter" }
  | { kind: "vault" }
  | { kind: "suggestions"; items: string[] }
  | { kind: "coach"; findings: CoachFinding[] };

/** What sits under an answer. Each block keeps what the owner did in it, so a reload shows it the same. */
export type Block =
  | { type: "command"; id: string; command: Command; done?: { txIds: string[] } }
  | {
      type: "make_card";
      id: string;
      prefill: Omit<CompiledCard, "status"> | null;
      questions: string[];
      /** `key` is the exact request it was armed from, so the form still shows it armed after a reload. */
      armed?: { cardId: string; key?: string };
      pending?: Record<string, PendingArm>;
    }
  | {
      type: "habits";
      id: string;
      account: string;
      own: boolean;
      tradeCount: number;
      habits: FoundHabit[];
      /** Keyed by evidence hash. */
      edits?: Record<string, HabitEdit>;
      armed?: Record<string, string>;
      pending?: Record<string, PendingArm>;
      rejected?: string[];
    }
  | { type: "funds"; id: string; direction: "deposit" | "withdraw"; amount: number | null; done?: { txIds: string[]; amount: string } }
  | { type: "trade"; id: string; side: "buy" | "sell"; tokenId: string; tokenSymbol: string; amount: number | null; done?: { txIds: string[]; amount: string; by?: "agent" } }
  | { type: "vault_setup"; id: string; reason: SetupReason; amount: number | null; perTrade: number | null; daily: number | null; done?: { txIds: string[]; amount: string } }
  | { type: "approvals"; id: string }
  | { type: "charter"; id: string }
  | { type: "vault"; id: string }
  | { type: "suggestions"; id: string; items: string[]; picked?: string }
  | { type: "coach"; id: string; findings: CoachFinding[]; done?: Record<string, "applied" | "dismissed"> };

/** The block a `block` event opens. */
export function blockFromPayload(p: BlockPayload, id: string): Block {
  switch (p.kind) {
    case "make_card":
      return { type: "make_card", id, prefill: p.prefill, questions: p.questions ?? [] };
    case "habits":
      return { type: "habits", id, account: p.account, own: p.own, tradeCount: p.tradeCount, habits: p.habits };
    case "funds":
      return { type: "funds", id, direction: p.direction, amount: p.amountEth };
    case "trade":
      return { type: "trade", id, side: p.side, tokenId: p.tokenId, tokenSymbol: p.tokenSymbol, amount: p.amount };
    case "vault_setup":
      return { type: "vault_setup", id, reason: p.reason, amount: p.amountEth, perTrade: p.perTradeEth, daily: p.dailyCapEth };
    case "suggestions":
      return { type: "suggestions", id, items: p.items.slice(0, 4) };
    case "coach":
      return { type: "coach", id, findings: p.findings };
    default:
      return { type: p.kind, id };
  }
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  blocks: Block[];
  sources: Record<string, Source>;
  status: "streaming" | "done" | "stopped" | "error";
  /** The tool running right now, in plain words, while no text has arrived. */
  step?: string;
}

export type ChatEvent =
  | { event: "text"; data: { delta: string } }
  | { event: "tool"; data: { name: "step"; payload: { tool: string; label: string } } }
  | { event: "tool"; data: { name: "card_preview"; payload: CompileResult } }
  | { event: "tool"; data: { name: "block"; payload: BlockPayload } }
  | { event: "tool"; data: { name: "answer_sources"; payload: Source[] } }
  | { event: "tool"; data: { name: "command"; payload: Command } }
  | { event: "done"; data: { stopReason?: string } }
  | { event: "error"; data: { error: string } };

/** Splits a server-sent event stream into events; keeps an incomplete tail for the next chunk. */
export function createSseParser(onEvent: (e: ChatEvent) => void) {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    let at: number;
    while ((at = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      try {
        onEvent({ event, data: JSON.parse(data.join("\n")) } as ChatEvent);
      } catch {
        // A malformed frame is dropped; the stream goes on.
      }
    }
  };
}

const REF = /\[\[([a-z]+:[A-Za-z0-9._-]+)\]\]/g;

/** The history the server reads: plain text, citations removed, each block noted in words. */
export function toWire(messages: ChatMessage[]): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.text.slice(0, 8000) });
      continue;
    }
    const notes = m.blocks.map(blockNote);
    const content = [
      m.text
        .replace(REF, "")
        .replace(/[ \t]+([.,;:])/g, "$1")
        .trim(),
      ...notes,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (content) out.push({ role: "assistant", content: content.slice(0, 8000) });
  }
  return out;
}

/** A block in words, for the model's history: what was shown and what the owner did in it. */
export function blockNote(b: Block): string {
  switch (b.type) {
    case "command":
      return `(Prepared for the owner to review: ${b.command.summary}.${b.done ? " The owner signed it." : " Not signed yet."})`;
    case "make_card":
      return `(Showed the card form${b.prefill ? `: ${b.prefill.sentence}` : " with default numbers"}.${b.armed ? " The owner armed it." : " Not armed yet."})`;
    case "habits": {
      const whose = b.own ? "the owner's" : `${b.account}'s`;
      const armed = Object.keys(b.armed ?? {}).length;
      return `(Showed ${b.habits.length} habit${b.habits.length === 1 ? "" : "s"} found in ${whose} trades${b.habits.length ? `: ${b.habits.map((h) => h.sentence).join(" ")}` : "."}${armed ? ` The owner armed ${armed}.` : ""})`;
    }
    case "funds":
      return `(Showed a ${b.direction} block${b.amount ? ` for ${b.amount} ETH` : ""}.${b.done ? ` The owner signed a ${b.direction} of ${b.done.amount} ETH.` : ""})`;
    case "trade": {
      const what = b.side === "buy" ? `buy ${b.tokenSymbol}${b.amount ? ` with ${b.amount} ETH` : ""}` : `sell ${b.amount ? `${b.amount} ` : ""}${b.tokenSymbol}`;
      const who = b.done?.by === "agent" ? "The agent made" : "The owner signed";
      const signed = b.done ? (b.side === "buy" ? ` ${who} a buy with ${b.done.amount} ETH.` : ` ${who} a sale of ${b.done.amount} ${b.tokenSymbol}.`) : " Not signed yet.";
      return `(Showed a block to ${what} now.${signed})`;
    }
    case "vault_setup":
      return `(Showed the vault setup${b.amount ? `, then a deposit of ${b.amount} ETH` : ""}.${b.done ? " The owner set the vault up." : " Not set up yet."})`;
    case "approvals":
      return "(Showed what waits for the owner's signature.)";
    case "charter":
      return "(Showed the Charter, each part editable.)";
    case "vault":
      return "(Showed the vault.)";
    case "suggestions":
      return `(Offered: ${b.items.join(" · ")}.${b.picked ? ` The owner picked "${b.picked}".` : ""})`;
    case "coach": {
      const answered = Object.entries(b.done ?? {}).map(([k, v]) => `${v} ${b.findings.find((f) => f.key === k)?.tokenSymbol ?? "one"}`);
      return `(Showed what to fix: ${b.findings.map((f) => f.mistake).join(" ")}${answered.length ? ` The owner ${answered.join(", ")}.` : ""})`;
    }
  }
}

export type Inline = { t: "text"; v: string } | { t: "bold"; v: string } | { t: "ref"; ref: string };
export type Para = { t: "p"; inline: Inline[] } | { t: "ul" | "ol"; items: Inline[][] };

function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|\[\[([a-z]+:[A-Za-z0-9._-]+)\]\]/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: "bold", v: m[1] } : { t: "ref", ref: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

/** A small, safe subset of markdown: paragraphs, lists, bold, and [[ref]] citations. While streaming, a half-written citation is held back. */
export function parseRich(text: string, streaming = false): Para[] {
  let src = text;
  if (streaming) src = src.replace(/\[\[[^\]]*\]?$|\*\*[^*]*$/, "");
  const paras: Para[] = [];
  const UL = /^\s*[-•*]\s+/;
  const OL = /^\s*\d+[.)]\s+/;
  for (const block of src.split(/\n{2,}/)) {
    // A block can mix a lead-in line and list items: each run of lines becomes its own paragraph or list.
    let text: string[] = [];
    let list: { t: "ul" | "ol"; items: Inline[][] } | null = null;
    const flushText = () => {
      if (text.length) paras.push({ t: "p", inline: inline(text.join("\n")) });
      text = [];
    };
    const flushList = () => {
      if (list) paras.push(list);
      list = null;
    };
    for (const line of block.split("\n")) {
      if (!line.trim()) continue;
      const kind = UL.test(line) ? "ul" : OL.test(line) ? "ol" : null;
      if (!kind) {
        flushList();
        text.push(line);
        continue;
      }
      flushText();
      if (list && (list as { t: string }).t !== kind) flushList();
      list ??= { t: kind, items: [] };
      list.items.push(inline(line.replace(kind === "ul" ? UL : OL, "")));
    }
    flushText();
    flushList();
  }
  return paras;
}

/** The refs an answer cites, in order, once each. */
export const citedRefs = (text: string) => [...new Set([...text.matchAll(REF)].map((m) => m[1]!))];

/** How a citation reads inside the sentence: a plain lead-in and the words that link ("on " + "4 Dec at 14:02"). */
export function refPhrase(s: Source, lead = true): { lead: string; link: string } {
  const on = (w: string) => (lead ? `${w} ` : "");
  switch (s.kind) {
    case "decision": {
      const when = s.label.split(" · ").slice(1).join(" · ") || s.label;
      const m = /^(\d{1,2} \w+) (\d{1,2}:\d{2})$/.exec(when);
      return { lead: on("on"), link: m ? `${m[1]} at ${m[2]}` : when };
    }
    case "charter":
      return { lead: on("in"), link: "your Charter" };
    case "vault":
      return { lead: on("in"), link: "your vault" };
    case "card":
      return { lead: on("on"), link: `your ${s.label}` };
    case "replay":
      return { lead: on("in"), link: `the ${s.label}` };
    case "coach":
      return { lead: on("in"), link: "what to fix" };
  }
}

/** The quiet line under an answer: "From decision #41 · Charter v3". */
export function sourceLine(text: string, sources: Record<string, Source>): string | null {
  const names = citedRefs(text)
    .map((r) => sources[r])
    .filter((s): s is Source => Boolean(s))
    .map((s) => (s.kind === "decision" ? `decision #${s.id}` : s.kind === "vault" ? "your vault" : s.label));
  return names.length ? `From ${names.join(" · ")}` : null;
}

/** Three first prompts, drawn from the owner's real cards; with none, from teaching one. */
export function starterPrompts(cards: Pick<CardRow, "status" | "tokenSymbol">[]): string[] {
  const armed = cards.find((c) => c.status === "armed");
  const any = armed ?? cards.find((c) => c.status !== "rejected");
  if (armed) {
    const s = armed.tokenSymbol;
    return [`Why didn't the ${s} card buy the last dip?`, `How often did the ${s} card fire this week?`, `Pause the ${s} card`];
  }
  if (any) {
    const s = any.tokenSymbol;
    return [`What would the ${s} card have done in my history?`, `Arm the ${s} card`, "What are my limits?"];
  }
  return ["Buy tAAPL when it drops 8% in a day, 0.0001 ETH, at most twice a week", "What can you do for me?", "What's in my vault?"];
}

export { describeCall } from "../../../lib/describe-call";

export const historyKey = (accountId: string) => `alter.chat.v1.${accountId}`;

/** An older saved block: the draft card preview became the make-card form. */
type LegacyCard = { type: "card"; id: string; result: CompiledCard; armed?: { cardId: string } };

function migrateBlock(b: Block | LegacyCard): Block | null {
  if (!b || typeof b !== "object" || typeof (b as { type?: unknown }).type !== "string") return null;
  if (b.type === "card") {
    const { status: _s, ...prefill } = b.result;
    return { type: "make_card", id: b.id, prefill, questions: [], ...(b.armed ? { armed: { cardId: b.armed.cardId } } : {}) };
  }
  return b;
}

/** Messages saved on this device; a stream cut off by a reload comes back as stopped. */
export function loadHistory(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
      .map((m) => ({
        ...m,
        blocks: ((m.blocks ?? []) as (Block | LegacyCard)[]).map(migrateBlock).filter((b): b is Block => b !== null),
        sources: m.sources ?? {},
        step: undefined,
        status: m.status === "streaming" ? "stopped" : m.status,
      }));
  } catch {
    return [];
  }
}

export const saveHistory = (messages: ChatMessage[]) => JSON.stringify(messages.slice(-100));

export const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
