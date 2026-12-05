import { durationWords } from "../../../lib/habits";
import type { Call, CardRow, CompileResult } from "../../../lib/types";

export type CompiledCard = Extract<CompileResult, { status: "ok" }>;

/** Something an answer cites. The model writes [[ref]]; the chip links to `url`. */
export interface Source {
  ref: string;
  kind: "card" | "decision" | "charter" | "vault" | "replay";
  id: string;
  url: string | null;
  label: string;
}

/** A prepared change: `calls` are signed in the wallet, `action` is a plain api request, `confirm` follows the signatures. */
export interface Command {
  kind: string;
  summary: string;
  calls: Call[];
  action?: { method: "PATCH"; path: string; body: Record<string, unknown> };
  confirm?: { path: string; body: Record<string, unknown> };
}

export type Block =
  | { type: "card"; id: string; result: CompiledCard; armed?: { cardId: string; txIds: string[] } }
  | { type: "command"; id: string; command: Command; done?: { txIds: string[] } };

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
    const notes = m.blocks.map((b) =>
      b.type === "card"
        ? `(Showed a draft card: ${b.result.sentence}${b.armed ? " The owner armed it." : " Not armed yet."})`
        : `(Prepared for the owner to review: ${b.command.summary}.${b.done ? " The owner signed it." : " Not signed yet."})`,
    );
    const content = [m.text.replace(REF, "").replace(/[ \t]+([.,;:])/g, "$1").trim(), ...notes].filter(Boolean).join("\n\n");
    if (content) out.push({ role: "assistant", content: content.slice(0, 8000) });
  }
  return out;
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
  return ["Buy SAUCE when it drops 8% in a day, 2 HBAR, at most twice a week", "What can you do for me?", "What's in my vault?"];
}

const TINYBAR = 1e8;
const hbar = (tinybar: string) => `${Number(BigInt(tinybar)) / TINYBAR} HBAR`;
const grouped = (n: number) => n.toLocaleString("en-US");

/** The exact values a call signs, as rows for the review tray (spec D5). */
export function describeCall(call: Call): { rows: { label: string; value: string; mono?: boolean }[]; signature: string } {
  const a = call.args;
  const rows: { label: string; value: string; mono?: boolean }[] = [];
  switch (call.fn) {
    case "setPaused":
      rows.push({ label: "Paused", value: a[0] === true ? "Yes" : "No" });
      break;
    case "setLimits":
      rows.push({ label: "Per trade", value: hbar(String(a[0])) }, { label: "Per day", value: hbar(String(a[1])) });
      break;
    case "setTokenAllowed":
      rows.push({ label: "Token", value: String(a[0]), mono: true }, { label: "Allowed", value: a[1] === true ? "Yes" : "No" });
      break;
    case "withdraw":
      rows.push({ label: "Amount", value: hbar(String(a[0])) });
      break;
    case "deposit":
      rows.push({ label: "Sends", value: `${call.payableHbar ?? "0"} HBAR` });
      break;
    case "setAgent":
      rows.push({ label: "Agent", value: String(a[0]), mono: true });
      break;
  }
  rows.push({ label: "Gas limit", value: grouped(call.gas) });
  return { rows, signature: `${call.fn}(${a.map(String).join(", ")})` };
}

/** The card's numbers as label/value pairs, the same words the Habits place uses. */
export function cardFigures(card: CompiledCard["card"]): { label: string; value: string }[] {
  const c = card.conditions;
  const move = c.priceChangePct < 0 ? "Drop" : "Rise";
  const figures = [
    { label: move, value: `${Math.abs(c.priceChangePct)}%` },
    { label: "Within", value: durationWords(c.windowMin) },
    { label: "Buy", value: `${card.action.sizeAmount} HBAR` },
    { label: "Then wait", value: durationWords(c.minMinutesSinceLastTrade) },
  ];
  if (c.maxExposurePct < 100) figures.push({ label: "Stop at", value: `${c.maxExposurePct}% of vault` });
  return figures;
}

export const historyKey = (accountId: string) => `alter.chat.v1.${accountId}`;

/** Messages saved on this device; a stream cut off by a reload comes back as stopped. */
export function loadHistory(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
      .map((m) => ({ ...m, blocks: m.blocks ?? [], sources: m.sources ?? {}, step: undefined, status: m.status === "streaming" ? "stopped" : m.status }));
  } catch {
    return [];
  }
}

export const saveHistory = (messages: ChatMessage[]) => JSON.stringify(messages.slice(-100));

export const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
