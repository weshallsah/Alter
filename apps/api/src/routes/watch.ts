// STUB (stage 3): docs/watch/contract.md §6. Stage 8 implements and registers it in app.ts after coachRoutes.
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";

export type WatchMove = { side: "sell"; pct: 25 } | { side: "buy"; eth: number } | null;
/** What GET /watch/alerts returns per alert; `text` is the W5 template, never rewritten. */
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

export const watchRoutes: FastifyPluginAsync<AppDeps> = async () => {
  throw new Error("not implemented: watchRoutes");
};
