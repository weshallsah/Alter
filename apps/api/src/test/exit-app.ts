// A bare Fastify for the exit-plan acceptance tests (docs/exits/contract.md §4.1: "Tests pass fakes on a bare Fastify,
// so deps.ts and test/helpers.ts are not touched"). It registers the routes these tests reach, with fake ExitSources.
import type { ExitVaultEvent, MovePoint } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, type AppDeps } from "../deps.js";
import { registerRateLimit } from "../rate-limit.js";
import { authRoutes } from "../routes/auth.js";
import { cardRoutes } from "../routes/cards.js";
import { chatRoutes } from "../routes/chat.js";
import { exitRoutes, type ExitPool, type ExitSources } from "../routes/exits.js";
import { habitRoutes } from "../routes/habits.js";
import { registerSession } from "../session.js";
import { dipHistory, fakeChain, RELAXED, SECRET, type TestAccount } from "./helpers.js";

/** Mutable fakes, per vault and token. Tests change them between requests. */
export interface FakeExitWorld {
  events: Map<string, ExitVaultEvent[]>;
  balances: Map<string, Map<string, bigint>>;
  pools: Map<string, ExitPool | null>;
  moves: Map<string, MovePoint[]>;
  /** Every syncMoves call, by token. */
  syncCalls: string[];
  /** When set, syncMoves throws it. */
  syncError: Error | null;
  /** When set, events() throws it. */
  eventsError: Error | null;
  /** Vaults whose TokenWithdrawn backfill has not run (withdrawnScanned → false). Default: every vault is scanned. */
  unscanned: Set<string>;
  /** Milliseconds pool() and syncMoves() wait before they answer (the latency test). */
  delays: { pool: number; syncMoves: number };
}

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export function fakeWorld(): FakeExitWorld {
  return { events: new Map(), balances: new Map(), pools: new Map(), moves: new Map(), syncCalls: [], syncError: null, eventsError: null, unscanned: new Set(), delays: { pool: 0, syncMoves: 0 } };
}

export function sourcesOf(w: FakeExitWorld): ExitSources {
  return {
    async events(vault) {
      if (w.eventsError) throw w.eventsError;
      return w.events.get(vault.toLowerCase()) ?? [];
    },
    async wallet(vault) {
      return { tokens: [...(w.balances.get(vault.toLowerCase()) ?? new Map<string, bigint>())].map(([tokenId, balance]) => ({ tokenId, balance })) };
    },
    async pool(token) {
      await wait(w.delays.pool);
      return w.pools.has(token) ? w.pools.get(token)! : null;
    },
    async syncMoves(token) {
      w.syncCalls.push(token);
      await wait(w.delays.syncMoves);
      if (w.syncError) throw w.syncError;
      return w.moves.get(token) ?? [];
    },
    async withdrawnScanned(vault) {
      return !w.unscanned.has(vault.toLowerCase());
    },
  };
}

export interface ExitApp {
  app: FastifyInstance;
  db: TestDatabase;
  chain: ReturnType<typeof fakeChain>;
  world: FakeExitWorld;
  deps: AppDeps;
  close(): Promise<void>;
}

/**
 * routes: which of exits, chat to register besides auth, cards and habits. omitSources: fakes left out, so the routes use
 * their defaults for those (exit-sources.test.ts leaves out syncMoves).
 */
export async function exitApp(
  extra: Partial<AppDeps> = {},
  routes: { exits?: boolean; chat?: boolean; omitSources?: (keyof ExitSources)[] } = { exits: true },
): Promise<ExitApp> {
  const db = await createTestDatabase();
  const chain = fakeChain();
  const world = fakeWorld();
  const deps: AppDeps = {
    checkDb: db.ping,
    db: db.db,
    sessionSecret: SECRET,
    secureCookies: false,
    chain: chain.ops,
    sleep: async () => {},
    tokenSymbol: async () => "tAAPL",
    history: async () => dipHistory(8),
    proxySecret: "",
    ...extra,
    rateLimits: { ...RELAXED, ...extra.rateLimits },
  };
  const app = Fastify({ logger: false });
  // The same error handler as app.ts.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.status(400).send({ error: "validation_error", issues: err.issues });
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
    return reply.status(500).send({ error: String((err as Error).message) });
  });
  registerSession(app, deps);
  registerRateLimit(app, deps);
  const sources: Partial<ExitSources> = sourcesOf(world);
  for (const k of routes.omitSources ?? []) delete sources[k];
  const withSources = { ...deps, exitSources: sources };
  app.register(authRoutes, deps);
  // cardRoutes, habitRoutes and exitRoutes all take exitSources (§4.4): re-arm and edit check pastLine, /habits sets FoundHabit.exit.
  app.register(cardRoutes, withSources);
  app.register(habitRoutes, withSources);
  if (routes.exits !== false) app.register(exitRoutes, withSources);
  if (routes.chat) app.register(chatRoutes, deps);
  return {
    app,
    db,
    chain,
    world,
    deps,
    async close() {
      await app.close();
      await db.drop();
    },
  };
}

/** A vault row plus the matching fake on-chain vault; returns its lower-case address. */
export async function addVault(x: ExitApp, account: TestAccount): Promise<string> {
  const d = x.chain.deployVault({ owner: account.accountId, perTradeLimit: 2_000_000_000_000_000n, dailyCap: 10_000_000_000_000_000n });
  x.chain.deploys.pop();
  await x.db.db.insert(schema.vaults).values({ ownerAccountId: account.accountId, ownerEvm: account.accountId, contractId: d.contractId, address: d.address, deployTx: d.txHash });
  return d.address.toLowerCase();
}

export async function addCharter(x: ExitApp, owner: string, o: { bannedTokens?: string[]; maxTradeAmount?: number; maxSlippageBps?: number } = {}) {
  await x.db.db.insert(schema.charters).values({
    ownerAccountId: owner,
    version: 1,
    hash: `h-${owner}`,
    statement: "s",
    allowedTokens: [],
    bannedTokens: o.bannedTokens ?? [],
    maxTradeAmount: o.maxTradeAmount ?? 1,
    dailyCapAmount: 10,
    maxSlippageBps: o.maxSlippageBps ?? 100,
  });
}

/**
 * An exit card row. The exit columns (§3.1) are set with raw SQL: before the stage-5 migration this fails with
 * "column "exit" of relation "cards" does not exist".
 */
export async function addExitCard(
  x: ExitApp,
  owner: string,
  token: string,
  leg: "take_profit" | "stop_loss",
  o: { status?: "armed" | "paused" | "pending_allow"; statusNote?: string | null; pct?: number; sellPct?: number; latched?: boolean } = {},
) {
  const pct = o.pct ?? (leg === "take_profit" ? 4 : -6);
  const [row] = await x.db.db
    .insert(schema.cards)
    .values({
      ownerAccountId: owner,
      sourceText: "Suggested by Alter: exit",
      conditions: { costChangePct: pct, minMinutesSinceLastTrade: 5, maxExposurePct: 0 } as never,
      action: { side: "sell", tokenOut: token, sellPct: o.sellPct ?? 25 },
      status: o.status ?? "armed",
    })
    .returning();
  await x.db.db.execute(
    sql`update cards set "exit" = ${JSON.stringify({ leg })}::jsonb, status_note = ${o.statusNote ?? null}, exit_latched = ${o.latched ?? false},
      exit_line_eth = ${o.latched ? 0.001 : null}, exit_clear_eth = ${o.latched ? 0.000995 : null}, exit_latch_block = ${o.latched ? 1 : null} where id = ${row!.id}`,
  );
  return row!;
}

/** Raw columns of one card, exit columns included. */
export async function cardRow(x: ExitApp, id: string) {
  const r = await x.db.db.execute(
    sql`select status, conditions, action, "exit", exit_latched, exit_line_eth, exit_clear_eth, exit_latch_block, status_note, updated_at from cards where id = ${id}`,
  );
  return r.rows[0] as Record<string, unknown> | undefined;
}
