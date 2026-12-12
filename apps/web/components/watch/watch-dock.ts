// STUB (stage 3): docs/watch/contract.md §8. Stage 9 implements.
import type { ChatMessage } from "@/app/(app)/chat/chat-lib";
import type { AlertView } from "./watch-list";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export const WATCH_POLL_MS = 15_000;
export const SEEN_MAX = 200;
export const seenKey = (accountId: string) => `alter.watch.seen.${accountId}`;

/** The alert ids this account has seen; bad JSON → []. */
export function readSeen(_storage: Pick<Storage, "getItem">, _accountId: string): string[] {
  return ni("readSeen");
}
/** Adds ids (newest last), keeps the last SEEN_MAX, saves, and returns the list. */
export function markSeen(_storage: Pick<Storage, "getItem" | "setItem">, _accountId: string, _ids: readonly string[]): string[] {
  return ni("markSeen");
}
/** Pending alerts whose id is neither seen nor in any message's watch_alert block; oldest first. */
export function unseenAlerts(_alerts: readonly AlertView[], _seen: readonly string[], _messages: readonly ChatMessage[]): AlertView[] {
  return ni("unseenAlerts");
}
/** The message the dock inserts for one alert. */
export function watchMessage(_alert: AlertView): Omit<ChatMessage, "id"> {
  return ni("watchMessage");
}
/** GET /watch/alerts?status=… on mount and every WATCH_POLL_MS while `enabled`; a failed fetch keeps the last list. */
export function useWatchAlerts(_opts: { enabled: boolean; status?: "pending" | "recent" }): { alerts: AlertView[] | null } {
  return ni("useWatchAlerts");
}

/** The window event that hands a free-text answer from a WatchList row to the chat dock (contract §8). */
export const WATCH_CHAT_EVENT = "alter:watch-chat";
export interface WatchChatRequest {
  alertId: string;
  text: string;
}
/** Asks the dock to open and send `text` in Watch mode for `alertId`: dispatches WATCH_CHAT_EVENT on window. */
export function openWatchChat(_alertId: string, _text: string): void {
  return ni("openWatchChat");
}
/** The dock's side: calls `fn` for every openWatchChat; returns the unsubscribe. */
export function onWatchChat(_fn: (req: WatchChatRequest) => void): () => void {
  return ni("onWatchChat");
}
