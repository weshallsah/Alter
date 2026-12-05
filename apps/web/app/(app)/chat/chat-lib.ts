import { durationWords } from "../../../lib/habits";
import { moveWord, sizeLabel, sizeText } from "../../../lib/card-size";
import { isSell, type Call, type CardRow, type CompileResult } from "../../../lib/types";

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
  { type: "card"; id: string; result: CompiledCard; armed?: { cardId: string; txIds: string[] } } | { type: "command"; id: string; command: Command; done?: { txIds: string[] } };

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
  return ["Buy SAUCE when it drops 8% in a day, 2 HBAR, at most twice a week", "What can you do for me?", "What's in my vault?"];
}

export { describeCall } from "../../../lib/describe-call";

/** The card's numbers as label/value pairs, the same words the Habits place uses. */
export function cardFigures(card: CompiledCard["card"]): { label: string; value: string }[] {
  const c = card.conditions;
  const sell = isSell(card.action);
  const figures = [
    { label: moveWord(c.priceChangePct), value: `${Math.abs(c.priceChangePct)}%` },
    { label: "Within", value: durationWords(c.windowMin) },
    { label: sizeLabel(card.action), value: sizeText(card.action) },
    { label: "Then wait", value: durationWords(c.minMinutesSinceLastTrade) },
  ];
  // A buy card's exposure is a ceiling, a sell card's a floor (0: none).
  if (sell ? c.maxExposurePct > 0 : c.maxExposurePct < 100) figures.push({ label: sell ? "Keep at least" : "Stop at", value: `${c.maxExposurePct}% of vault` });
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
