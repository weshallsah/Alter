"use client";

// STUB (stage 3): props from docs/watch/contract.md §8 and AlertView from §6. Stage 9 implements.
export type WatchMove = { side: "sell"; pct: 25 } | { side: "buy"; eth: number } | null;
export interface AlertView {
  id: string;
  tokenId: string;
  tokenSymbol: string;
  realTicker: string;
  direction: "fall" | "rise";
  confidence: "low" | "medium" | "high";
  trigger: "news" | "pattern" | "both";
  text: string;
  counts: { similar: number; fell: number; rose: number; baseFell: number; baseRose: number; horizonH: 4 } | null;
  headlines: { title: string; publisher: string; url: string; at: string }[];
  move: WatchMove;
  status: "pending" | "acted" | "failed" | "ignored" | "expired";
  reason: string | null;
  fixture: boolean;
  chatOrderId: string | null;
  cardId: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}
/** What the row shows after the owner settled it here, before the next poll (contract §8). */
export type WatchDone = { what: "acted" | "ignored" | "failed"; detail?: string; decidedAt?: string };

export function WatchList(_props: {
  alerts: AlertView[];
  done?: Record<string, WatchDone>;
  onDone: (id: string, what: "acted" | "ignored" | "failed", detail?: string) => void;
}): never {
  throw new Error("not implemented: WatchList");
}

/** The one "agent can't make this trade" shape (contract §6): the same from /answer and in a watch_prepared block. */
export interface WatchRefusal {
  side: "buy" | "sell";
  reason: string;
  fits: { amount: string; pct?: number; ethMoved: number } | null;
}
export type WatchPrepared =
  | {
      kind: "trade";
      block: { kind: "trade"; side: "buy" | "sell"; tokenId: string; tokenSymbol: string; amount: string; alertId: string };
      quote: { minOut: string; outUnit: string; [k: string]: unknown };
      agent: { can: true };
    }
  | { kind: "make_card"; prefill: Record<string, unknown>; sentence: string; confirmText: string };
export type WatchPrepareReply = { prepared: WatchPrepared } | { refusal: WatchRefusal };
/** The chat block a Watch-mode turn emits (contract §7); message.tsx renders it with WatchPrepared. */
export interface WatchPreparedBlock {
  kind: "watch_prepared";
  alertId: string;
  tokenSymbol: string;
  reply: WatchPrepareReply;
}

/** The prepared / refused states of a WatchList row on their own, for a watch_prepared chat block (contract §8). */
export function WatchPrepared(_props: { block: WatchPreparedBlock; onDone?: (what: "acted" | "failed", detail?: string) => void }): never {
  throw new Error("not implemented: WatchPrepared");
}
