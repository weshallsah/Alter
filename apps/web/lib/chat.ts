import type { ChatAnswer } from "@/lib/types";

/** Shown when the chat is empty. Each is sent as typed. */
export const SUGGESTIONS = [
  "What did my agent do today?",
  "Why was my last trade refused?",
  "How much of my daily limit is left?",
  "How do I teach a new habit?",
] as const;

export interface ChatTurn {
  id: number;
  question: string;
  reply: ChatAnswer | null;
  /** Why the call failed, when it did. The question stays so it can be retried. */
  error: string | null;
  /** True while the call failed because no LLM key is set: a retry will not help. */
  noKey?: boolean;
}

export interface SavedChat {
  open: boolean;
  turns: ChatTurn[];
}

export const CHAT_KEY = "alter.chat";
/** Conversation kept per tab, newest last. */
export const MAX_TURNS = 20;

/** Read the saved chat; anything malformed is dropped rather than trusted. */
export function parseSavedChat(raw: string | null): SavedChat {
  const empty: SavedChat = { open: false, turns: [] };
  if (!raw) return empty;
  try {
    const v = JSON.parse(raw) as Partial<SavedChat>;
    const turns = Array.isArray(v.turns)
      ? v.turns.filter(
          (t): t is ChatTurn =>
            !!t && typeof t.id === "number" && typeof t.question === "string" && (t.reply === null || (typeof t.reply === "object" && typeof t.reply.answer === "string" && Array.isArray(t.reply.citations))),
        )
      : [];
    // A call that was still running when the page went away is not running any more.
    return { open: v.open === true, turns: turns.filter((t) => t.reply !== null || t.error !== null).slice(-MAX_TURNS) };
  } catch {
    return empty;
  }
}

export function serializeChat(chat: SavedChat): string {
  return JSON.stringify({ open: chat.open, turns: chat.turns.filter((t) => t.reply !== null || t.error !== null).slice(-MAX_TURNS) });
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Whether two boxes share any area. Touching edges do not count. */
export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Whether a box has any area inside the viewport, so it is something the owner can see and press. */
export function onScreen(b: Box, viewport: { width: number; height: number }): boolean {
  return b.right > 0 && b.bottom > 0 && b.left < viewport.width && b.top < viewport.height && b.right > b.left && b.bottom > b.top;
}

/**
 * The chat must never cover the Approve and Reject buttons or a confirm dialog. Given the
 * chat's boxes and the boxes it must keep clear, says what to do: minimise the open panel,
 * and hide the button while it sits on top of one.
 */
export function keepClear(chat: { panel: Box | null; launcher: Box | null }, protectedBoxes: Box[], viewport: { width: number; height: number }) {
  const visible = protectedBoxes.filter((b) => onScreen(b, viewport));
  return {
    minimise: chat.panel !== null && visible.some((b) => overlaps(chat.panel!, b)),
    hideLauncher: chat.launcher !== null && visible.some((b) => overlaps(chat.launcher!, b)),
  };
}

/** Where a cited record is shown when the API sent no link (an older API). */
export function citationHref(c: { ref: string; href?: string }): string {
  if (c.href) return c.href;
  if (c.ref.startsWith("decision:")) return `#decision-${c.ref.slice("decision:".length)}`;
  if (c.ref.startsWith("card:")) return `#card-${c.ref.slice("card:".length)}`;
  if (c.ref.startsWith("charter:")) return "#limits";
  if (c.ref === "wallet") return "#wallet";
  return "#metrics";
}

/** Turn a failed /chat call into what the owner sees. A 503 means no LLM key: retrying will not help. */
export function chatError(message: string): { error: string; noKey: boolean } {
  if (/LLM_API_KEY/.test(message)) return { error: NO_KEY_MESSAGE, noKey: true };
  return { error: `I couldn't get an answer just now (${message.replace(/\.$/, "")}). Check your connection and try again.`, noKey: false };
}

export const NO_KEY_MESSAGE =
  "The assistant is switched off because no language model key is set. Whoever runs Alter can add LLM_API_KEY to the .env file and restart it. Everything else on the page works without it.";
