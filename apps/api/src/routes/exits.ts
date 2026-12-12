// STUB (stage 3 gate). GET /exits, POST /exits/:token/arm, POST /exits/:token/dismiss: docs/exits/contract.md §4.
// Stage 6 replaces every body below. The ExitSources shapes here are the ones the acceptance tests fake.
import type { ExitPlan, ExitVaultEvent, MovePoint } from "@alter/core";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../deps.js";

/** The pool of one token, now: reserves in whole units, plus the token's symbol and decimals. */
export interface ExitPool {
  ethReserve: number;
  tokenReserve: number;
  symbol: string;
  decimals: number;
}

/**
 * Where /exits reads from. Defaults: vault_events rows, chain.readWallet, getPool, defaultSyncMoves() (../exit-moves.ts,
 * which keeps tx hashes; never syncLogsCached, which drops them), and vault_scans.withdrawn_scanned (no row → false).
 */
export interface ExitSources {
  /** This vault's stored events. */
  events(vault: string): Promise<ExitVaultEvent[]>;
  /** The vault's token balances, raw units. */
  wallet(vault: string): Promise<{ tokens: { tokenId: string; balance: bigint }[] }>;
  /** Null when the token has no pool. */
  pool(token: string): Promise<ExitPool | null>;
  /** Pool price points with the hash of the swap that set each (null when unknown); feeds typicalMovePct. */
  syncMoves(token: string, ownTxHashes: ReadonlySet<string>): Promise<MovePoint[]>;
  /** §3.2/§4.1: has the worker's TokenWithdrawn backfill run for this vault? False → no plan, every held token cost_pending. */
  withdrawnScanned(vault: string): Promise<boolean>;
}

export type ExitNoneEntry = { tokenId: string; tokenSymbol: string; reason: "banned" | "missing_units" | "unknown_cost" | "no_legs" | "no_price" | "cost_pending"; text: string };
export interface ExitsResponse {
  plans: ExitPlan[];
  none: ExitNoneEntry[];
  computedAt: string;
}

/** Shared by /exits, /habits and chat. */
export async function readExits(_deps: AppDeps, _accountId: string, _sources?: Partial<ExitSources>): Promise<ExitsResponse> {
  throw new Error("not implemented: readExits");
}

/**
 * §4.4: would turning on this exit card, with these numbers, sell at once? Works out exitPlan for the card's token with
 * legs = [its leg] and edits = its line and share, whatever other legs are present. Null when the token has no plan
 * (any none reason, or the leg is dropped): then nothing is checked and the worker's fail-closed rules apply.
 * Throws HttpError(409, the cost_pending text) while the vault's withdrawals are not scanned.
 */
export async function exitCardPastLine(
  _deps: AppDeps,
  _accountId: string,
  _card: { conditions: { costChangePct?: number }; action: { tokenOut: string; sellPct?: number }; exit: { leg: "take_profit" | "stop_loss" } },
  _sources?: Partial<ExitSources>,
): Promise<{ pastLine: boolean; /** round1(|quote ÷ avg cost − 1| × 100) */ p: number; /** the share after exitPlan's rules */ sellPct: number } | null> {
  throw new Error("not implemented: exitCardPastLine");
}

export const exitRoutes: FastifyPluginAsync<AppDeps & { exitSources?: Partial<ExitSources> }> = async (app) => {
  app.get("/exits", async () => {
    throw new Error("not implemented: GET /exits");
  });
  app.post("/exits/:token/arm", async () => {
    throw new Error("not implemented: POST /exits/:token/arm");
  });
  app.post("/exits/:token/dismiss", async () => {
    throw new Error("not implemented: POST /exits/:token/dismiss");
  });
};
