import type { Db } from "@alter/db";
import type { Habit, Network, PricePoint, Trade } from "@alter/core";
import type { FastifyRequest } from "fastify";
import type { ChainOps } from "./chain.js";
import type { Extraction } from "./compile.js";
import type { ChatModel } from "./llm/chat.js";
import type { Limit, LimitName } from "./rate-limit.js";

export interface AppDeps {
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
  db?: Db;
  /** HMAC key for the session cookie, 32+ characters. Sign-in answers 503 without it. */
  sessionSecret?: string;
  /** The dashboard's origin, named in the sign-in message. Defaults to APP_ORIGIN, then http://localhost:3000. */
  appOrigin?: string;
  /** Adds `Secure` to the session cookie. Defaults to COOKIE_SECURE=1 or NODE_ENV === "production". */
  secureCookies?: boolean;
  /** Session cookie name. Defaults to SESSION_COOKIE_NAME, then `__Host-alter_session` when Secure, else `alter_session`. */
  sessionCookieName?: string;
  /** Chain reads and the vault deploy. Each missing entry falls back to the live @alter/chain call. */
  chain?: Partial<ChainOps>;
  /** Pause between chain re-reads while the mirror node catches up. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** Read an account's swap history and the price series of the tokens it traded. */
  history?: (accountId: string, network: Network) => Promise<HistoryResult>;
  /** Display symbol of a token. Defaults to a mirror-node lookup. */
  tokenSymbol?: (tokenId: string, network: Network) => Promise<string>;
  /** Ask the LLM to re-word a habit sentence. Absent when no LLM key is set. The result is checked by code. */
  word?: (habit: Habit, tokenSymbol: string, sentence: string) => Promise<string>;
  /** Ask the LLM to read the owner's card text into CardInput fields. Absent when no LLM key is set. */
  extract?: (ownerText: string) => Promise<Extraction>;
  /** The chat model (POST /chat). Absent when no LLM key is set. */
  chat?: ChatModel;
  /** Shared secret the web proxy sends in x-alter-proxy. Defaults to PROXY_SECRET; empty turns the check off (local development). */
  proxySecret?: string;
  /** Vaults the api may deploy in any 24 hours, across all accounts. Defaults to MAX_DEPLOYS_PER_DAY, then 20. */
  maxDeploysPerDay?: number;
  /** Overrides of the per-route rate limits (see DEFAULT_LIMITS). */
  rateLimits?: Partial<Record<LimitName, Limit>>;
  logger?: boolean;
  /** GET /agent/stream: how often it polls agent_events, its heartbeat, and when it ends so the browser reconnects. */
  agentStreamPollMs?: number;
  agentStreamHeartbeatMs?: number;
  agentStreamMaxMs?: number;
}

/** What the history reader returns (see getHistory in @alter/chain). */
export interface HistoryResult {
  source: "live" | "sample";
  label?: string;
  note?: string;
  trades: Trade[];
  pricesByToken: Record<string, PricePoint[]>;
  from: string;
  to: string;
  /** Transaction IDs made by scripts/seed-history.ts (seeded demo data). */
  seededTxIds?: string[];
}

/** An error with an HTTP status and a message that is safe to show the user. */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function requireDb(deps: AppDeps): Db {
  if (!deps.db) throw new HttpError(503, "The database is not available.");
  return deps.db;
}

/** The signed-in account, or 401. */
export function requireAccount(deps: AppDeps, req: FastifyRequest): string {
  requireDb(deps);
  if (!req.account) throw new HttpError(401, "Sign in with your wallet first.");
  return req.account;
}
