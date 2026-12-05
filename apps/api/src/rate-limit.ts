import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError, type AppDeps } from "./deps.js";
import { postgresStore } from "./rate-limit-store.js";

/** Requests per window for each limited action. */
export interface Limit {
  max: number;
  windowMs: number;
}

export type LimitName = "nonce" | "chat" | "compile" | "habits" | "wording" | "vault";

const MINUTE = 60_000;
export const DEFAULT_LIMITS: Record<LimitName, Limit> = {
  nonce: { max: 10, windowMs: MINUTE },
  chat: { max: 20, windowMs: MINUTE },
  compile: { max: 20, windowMs: MINUTE },
  habits: { max: 30, windowMs: MINUTE },
  /** LLM re-wordings of habit sentences; past it the code's own sentence is shown. */
  wording: { max: 10, windowMs: MINUTE },
  vault: { max: 5, windowMs: 10 * MINUTE },
};

export const limitOf = (deps: AppDeps, name: LimitName): Limit => deps.rateLimits?.[name] ?? DEFAULT_LIMITS[name];

/** The caller's IP, as forwarded by the web proxy when its secret matched (see proxy.ts). */
export const ipKey = (req: FastifyRequest) => `ip:${req.clientIp || req.ip}`;

/** The signed-in account, else the caller's IP. */
export const callerKey = (req: FastifyRequest) => (req.account ? `account:${req.account}` : ipKey(req));

/** Counts live in Postgres when there is a database, so replicas share them; else in memory. */
export function registerRateLimit(app: FastifyInstance, deps: AppDeps): void {
  app.register(rateLimit, {
    global: false,
    ...(deps.db ? { store: postgresStore(deps.db) } : {}),
    keyGenerator: callerKey,
    errorResponseBuilder: (_req, ctx) => new HttpError(429, `Too many requests. Try again in ${ctx.after}.`),
  });
}

/** Route options that apply limit `name`, keyed by `key` (default: account, else IP). */
export function limited(deps: AppDeps, name: LimitName, key?: (req: FastifyRequest) => string) {
  const { max, windowMs } = limitOf(deps, name);
  return { config: { rateLimit: { max, timeWindow: windowMs, ...(key ? { keyGenerator: key } : {}) } } };
}
