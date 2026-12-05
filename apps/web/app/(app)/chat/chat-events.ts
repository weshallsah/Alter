import { blockFromPayload, type ChatEvent, type ChatMessage } from "./chat-lib";

/** One server-sent event applied to the answer it belongs to: text grows, steps show, sources and blocks land. */
export function reduceEvent(m: ChatMessage, e: ChatEvent, id: () => string): ChatMessage {
  if (e.event === "text") return { ...m, text: m.text + e.data.delta, step: undefined };
  if (e.event === "done") return { ...m, status: "done", step: undefined };
  if (e.event === "error") return { ...m, status: "error", step: undefined };
  const d = e.data;
  switch (d.name) {
    case "step":
      return { ...m, step: d.payload.label };
    case "answer_sources":
      return { ...m, sources: { ...m.sources, ...Object.fromEntries(d.payload.map((s) => [s.ref, s])) } };
    case "block":
      return { ...m, step: undefined, blocks: [...m.blocks, blockFromPayload(d.payload, id())] };
    case "card_preview": {
      // An older server: the compiled card opens the same make-card form.
      if (d.payload.status !== "ok") return m;
      const { status: _s, ...prefill } = d.payload;
      return { ...m, step: undefined, blocks: [...m.blocks, blockFromPayload({ kind: "make_card", prefill, questions: [] }, id())] };
    }
    case "command":
      return { ...m, step: undefined, blocks: [...m.blocks, { type: "command", id: id(), command: d.payload }] };
    default:
      return m;
  }
}
