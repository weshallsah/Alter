import { renderCard, safeTokenSymbol, type Verdict } from "@alter/core";
import type { Address } from "@alter/chain";
import { schema, type Db } from "@alter/db";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { cardMetrics, emptyMetrics, settleEvents, shownVerdict, type CardMetrics } from "../card-metrics.js";
import { chainOf, type ChainOps } from "../chain.js";
import { requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, latestCharter } from "../vaults.js";

const { cards, decisions, intents, pricePoints, vaults, workerStatus, workerTicks } = schema;

/** Each range is cut into equal buckets that every panel shares, so their crosshairs line up. */
export const RANGES = {
  "1h": { ms: 3_600_000, bucketMs: 60_000 },
  "24h": { ms: 86_400_000, bucketMs: 900_000 },
  "7d": { ms: 7 * 86_400_000, bucketMs: 7_200_000 },
} as const;
export type RangeKey = keyof typeof RANGES;

const QuerySchema = z.object({ range: z.enum(["1h", "24h", "7d"]).default("24h") });
/** Price lines are thinned to about this many points per range. */
const PRICE_POINTS = 240;
const NETWORK_CACHE_MS = 5000;

export interface Window {
  range: RangeKey;
  bucketMs: number;
  /** Start of the first bucket. */
  from: number;
  /** Start of the last bucket (the one holding now). */
  last: number;
  to: number;
  buckets: number[];
}

export function windowFor(range: RangeKey, now: number): Window {
  const { ms, bucketMs } = RANGES[range];
  const n = ms / bucketMs;
  const last = Math.floor(now / bucketMs) * bucketMs;
  const from = last - (n - 1) * bucketMs;
  return { range, bucketMs, from, last, to: now, buckets: Array.from({ length: n }, (_, i) => from + i * bucketMs) };
}

const iso = (ms: number) => new Date(ms).toISOString();
const bucketOf = (col: unknown, ms: number) => sql<number>`(floor(extract(epoch from ${col}) * 1000 / ${ms}) * ${ms})::float8`;

export type ErrorCategory = "mirror" | "hcs" | "swap" | "other";

/** Worker errors are shared by everyone who opens Activity and may be about another owner's vault, so only their kind is shown. */
export function errorCategory(text: string): ErrorCategory {
  if (/\bhcs\b|topic/i.test(text)) return "hcs";
  if (/swap|revert|router|slippage|CONTRACT_|INSUFFICIENT_/i.test(text)) return "swap";
  if (/mirror|\bHTTP \d{3}\b|fetch failed|timed? ?out|ECONN|ETIMEDOUT/i.test(text)) return "mirror";
  return "other";
}

const rowsOf = async <T>(db: Db, query: ReturnType<typeof sql>) => (await db.execute(query)).rows as T[];

async function lastTickAt(db: Db): Promise<string | null> {
  const [tick] = await db.select({ at: workerTicks.at }).from(workerTicks).orderBy(desc(workerTicks.at)).limit(1);
  if (tick) return tick.at.toISOString();
  const [status] = await db.select({ at: workerStatus.lastTickAt }).from(workerStatus).where(eq(workerStatus.id, 1));
  return status?.at.toISOString() ?? null;
}

interface TickBucket {
  bucket: number;
  n: number;
  ms: number | null;
  vaults: number;
  decisions: number;
  errors: number;
  error: string | null;
}

async function tickBuckets(db: Db, w: Window): Promise<Map<number, TickBucket>> {
  const rows = await rowsOf<TickBucket>(
    db,
    sql`SELECT ${bucketOf(workerTicks.at, w.bucketMs)} AS bucket, count(*)::int AS n, avg(${workerTicks.durationMs})::float8 AS ms,
               max(${workerTicks.vaultsRead})::int AS vaults, sum(${workerTicks.decisions})::int AS decisions,
               count(${workerTicks.error})::int AS errors,
               (array_agg(${workerTicks.error} ORDER BY ${workerTicks.at} DESC) FILTER (WHERE ${workerTicks.error} IS NOT NULL))[1] AS error
        FROM ${workerTicks} WHERE ${workerTicks.at} >= ${iso(w.from)} GROUP BY 1`,
  );
  return new Map(rows.map((r) => [Number(r.bucket), r]));
}

async function heartbeat(db: Db, w: Window) {
  const byBucket = await tickBuckets(db, w);
  const errors = await db
    .select({ at: workerTicks.at, error: workerTicks.error })
    .from(workerTicks)
    .where(and(gte(workerTicks.at, new Date(w.from)), sql`${workerTicks.error} IS NOT NULL`))
    .orderBy(desc(workerTicks.at))
    .limit(5);
  const [avg] = await db
    .select({ ms: sql<number | null>`avg(${workerTicks.durationMs})::float8` })
    .from(workerTicks)
    .where(gte(workerTicks.at, new Date(w.from)));
  return {
    lastTickAt: await lastTickAt(db),
    avgMs: avg?.ms === null || avg?.ms === undefined ? null : Math.round(avg.ms),
    ticks: w.buckets.map((b) => {
      const t = byBucket.get(b);
      return {
        at: iso(b),
        count: t?.n ?? 0,
        ms: t?.ms === null || t?.ms === undefined ? null : Math.round(t.ms),
        vaults: t?.vaults ?? 0,
        decisions: t?.decisions ?? 0,
        errors: t?.errors ?? 0,
        ...(t?.error ? { error: errorCategory(t.error) } : {}),
      };
    }),
    errors: errors.map((e) => ({ at: e.at.toISOString(), error: errorCategory(e.error ?? "") })),
  };
}

type VerdictCounts = Record<Verdict, number>;
const zero = (): VerdictCounts => ({ allow: 0, ask: 0, refuse: 0 });

/** A decision's trade status, or the status its "settled" row found later for an UNKNOWN trade. */
const settledStatus = sql`coalesce((SELECT s.tx_status FROM ${decisions} s WHERE s.intent_id = ${decisions.intentId} AND s.event = 'settled' ORDER BY s.id DESC LIMIT 1), ${decisions.txStatus})`;

/** Agent decisions (not the owner's answers to asks) per bucket and verdict; `owner` null counts everyone. */
async function verdictBuckets(db: Db, w: Window, owner: string | null): Promise<Map<number, VerdictCounts>> {
  const rows = await rowsOf<{ bucket: number; verdict: Verdict; n: number }>(
    db,
    sql`SELECT ${bucketOf(decisions.createdAt, w.bucketMs)} AS bucket,
          CASE WHEN ${decisions.verdict} = 'allow' AND ${settledStatus} IS DISTINCT FROM 'SUCCESS' AND ${settledStatus} IS DISTINCT FROM 'UNKNOWN'
            THEN 'refuse' ELSE ${decisions.verdict} END AS verdict,
          count(*)::int AS n
        FROM ${decisions}
        JOIN ${intents} ON ${intents.id} = ${decisions.intentId}
        JOIN ${cards} ON ${cards.id} = ${intents.cardId}
        WHERE ${decisions.event} = 'evaluated' AND ${decisions.createdAt} >= ${iso(w.from)}
          ${owner === null ? sql`` : sql`AND ${cards.ownerAccountId} = ${owner}`}
        GROUP BY 1, 2`,
  );
  const out = new Map<number, VerdictCounts>();
  for (const r of rows) {
    const c = out.get(Number(r.bucket)) ?? zero();
    c[r.verdict] = r.n;
    out.set(Number(r.bucket), c);
  }
  return out;
}

const startOfUtcDay = (now: number) => Math.floor(now / 86_400_000) * 86_400_000;

/** HBAR the agent spent from the owner's vault: allowed trades that went through. */
async function spentSince(db: Db, owner: string, since: number, w: Window | null) {
  const where = sql`${decisions.event} = 'evaluated' AND ${decisions.verdict} = 'allow' AND ${settledStatus} = 'SUCCESS'
                    AND ${cards.ownerAccountId} = ${owner} AND ${decisions.createdAt} >= ${iso(since)}`;
  const from = sql`FROM ${decisions} JOIN ${intents} ON ${intents.id} = ${decisions.intentId} JOIN ${cards} ON ${cards.id} = ${intents.cardId}`;
  if (!w) {
    const [r] = await rowsOf<{ hbar: number | null }>(db, sql`SELECT sum(${intents.amountIn})::float8 AS hbar ${from} WHERE ${where}`);
    return r?.hbar ?? 0;
  }
  return rowsOf<{ bucket: number; hbar: number }>(
    db,
    sql`SELECT ${bucketOf(decisions.createdAt, w.bucketMs)} AS bucket, sum(${intents.amountIn})::float8 AS hbar ${from} WHERE ${where} GROUP BY 1`,
  );
}

async function spend(db: Db, chain: ChainOps, owner: string, w: Window, warn: (err: unknown) => void) {
  const rows = (await spentSince(db, owner, w.from, w)) as { bucket: number; hbar: number }[];
  const byBucket = new Map(rows.map((r) => [Number(r.bucket), r.hbar]));
  const series = w.buckets.map((b) => ({ at: iso(b), hbar: byBucket.get(b) ?? 0 }));
  const resetsAt = iso(startOfUtcDay(w.to) + 86_400_000);

  const vault = await findVault(db, owner);
  if (vault) {
    try {
      const wallet = await chain.readWallet(vault.address as Address);
      return {
        today: Number(wallet.spentToday) / 1e8,
        cap: Number(wallet.dailyCap) / 1e8,
        perTrade: Number(wallet.perTradeLimit) / 1e8,
        source: "vault" as const,
        resetsAt,
        series,
      };
    } catch (err) {
      warn(err);
    }
  }
  const charter = await latestCharter(db, owner);
  return {
    today: (await spentSince(db, owner, startOfUtcDay(w.to), null)) as number,
    cap: charter?.dailyCapAmount ?? null,
    perTrade: charter?.maxTradeAmount ?? null,
    source: charter ? ("charter" as const) : ("none" as const),
    resetsAt,
    series,
  };
}

export interface ActivityCard {
  id: string;
  sentence: string;
  status: string;
  tokenId: string;
  symbol: string;
  /** Counts within the range; `lastFiredAt` is the last fire ever. */
  metrics: CardMetrics;
  /** Fires whose transaction went through. */
  trades: number;
  refusedByRule: Record<string, number>;
}

export const activityRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const symbols = new Map<string, Promise<string>>();
  const symbolOf = (tokenId: string) => {
    if (!symbols.has(tokenId)) {
      symbols.set(
        tokenId,
        chain
          .getToken(tokenId)
          .then((t) => safeTokenSymbol(t.symbol, tokenId))
          .catch(() => {
            symbols.delete(tokenId);
            return tokenId;
          }),
      );
    }
    return symbols.get(tokenId)!;
  };

  /** The signed-in owner's monitor: the shared worker heartbeat, then only their own cards, decisions and spend. */
  app.get("/activity", async (req) => {
    const owner = requireAccount(deps, req);
    const { range } = QuerySchema.parse(req.query);
    const db = requireDb(deps);
    const w = windowFor(range, Date.now());

    const myCards = await db
      .select()
      .from(cards)
      .where(and(eq(cards.ownerAccountId, owner), inArray(cards.status, ["armed", "paused", "pending_allow"])))
      .orderBy(desc(cards.createdAt));
    const cardIds = myCards.map((c) => c.id);

    const rawEvents = cardIds.length
      ? await db
          .select({
            intentId: decisions.intentId,
            cardId: intents.cardId,
            tokenOut: intents.tokenOut,
            event: decisions.event,
            verdict: decisions.verdict,
            failedCheck: decisions.failedCheck,
            txStatus: decisions.txStatus,
            createdAt: decisions.createdAt,
          })
          .from(decisions)
          .innerJoin(intents, eq(decisions.intentId, intents.id))
          .where(inArray(intents.cardId, cardIds))
      : [];
    const events = settleEvents(rawEvents);
    const inRange = events.filter((e) => e.createdAt.getTime() >= w.from);
    const ranged = cardMetrics(inRange);
    const ever = cardMetrics(events);

    const [hb, verdicts, spent] = await Promise.all([
      heartbeat(db, w),
      verdictBuckets(db, w, owner),
      spend(db, chain, owner, w, (err) => app.log.warn(err)),
    ]);

    const armedTokens = [...new Set(myCards.filter((c) => c.status === "armed").map((c) => c.action.tokenOut))];
    const priceBucket = Math.max(5000, Math.round(RANGES[range].ms / PRICE_POINTS));
    const prices = await Promise.all(
      armedTokens.map(async (tokenId) => {
        const points = await rowsOf<{ at: number; price: number }>(
          db,
          sql`SELECT ${bucketOf(pricePoints.at, priceBucket)} AS at, avg(${pricePoints.price})::float8 AS price
              FROM ${pricePoints} WHERE ${pricePoints.tokenId} = ${tokenId} AND ${pricePoints.at} >= ${iso(w.from)}
              GROUP BY 1 ORDER BY 1`,
        );
        const tokenCards = new Set(myCards.filter((c) => c.action.tokenOut === tokenId).map((c) => c.id));
        return {
          tokenId,
          symbol: await symbolOf(tokenId),
          cardIds: [...tokenCards],
          points: points.map((p) => ({ at: iso(Number(p.at)), price: p.price })),
          fires: inRange
            .filter((e) => e.event === "evaluated" && tokenCards.has(e.cardId))
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .map((e) => ({ at: e.createdAt.toISOString(), verdict: shownVerdict(e), cardId: e.cardId })),
        };
      }),
    );

    const cardsOut: ActivityCard[] = await Promise.all(
      myCards.map(async (c) => {
        const mine = inRange.filter((e) => e.cardId === c.id);
        const refusedByRule: Record<string, number> = {};
        for (const e of mine) {
          if (e.event === "evaluated" && shownVerdict(e) === "refuse") {
            const rule = e.verdict === "allow" ? "onchain_rejected" : (e.failedCheck ?? "other");
            refusedByRule[rule] = (refusedByRule[rule] ?? 0) + 1;
          }
        }
        const symbol = await symbolOf(c.action.tokenOut);
        const base = ranged.get(c.id) ?? emptyMetrics();
        return {
          id: c.id,
          sentence: renderCard(c, symbol),
          status: c.status,
          tokenId: c.action.tokenOut,
          symbol,
          metrics: { ...base, lastFiredAt: ever.get(c.id)?.lastFiredAt ?? null },
          trades: mine.filter((e) => e.txStatus === "SUCCESS").length,
          refusedByRule,
        };
      }),
    );

    return {
      range,
      bucketMs: w.bucketMs,
      from: iso(w.from),
      to: iso(w.to),
      heartbeat: hb,
      decisions: w.buckets.map((b) => ({ bucket: iso(b), ...(verdicts.get(b) ?? zero()) })),
      spend: spent,
      prices,
      cards: cardsOut,
    };
  });

  const networkCache = new Map<RangeKey, { at: number; value: unknown }>();

  /** Anonymous totals across every vault Alter watches. Never an account ID, vault or card of anyone. */
  app.get("/network", async (req) => {
    const { range } = QuerySchema.parse(req.query);
    const hit = networkCache.get(range);
    if (hit && Date.now() - hit.at < NETWORK_CACHE_MS) return hit.value;
    const db = requireDb(deps);
    const w = windowFor(range, Date.now());

    const [[watched], [armed], [firstTick], ticks, verdicts, last] = await Promise.all([
      db
        .select({ n: sql<number>`count(DISTINCT ${vaults.id})::int` })
        .from(vaults)
        .innerJoin(cards, and(eq(cards.ownerAccountId, vaults.ownerAccountId), eq(cards.status, "armed"))),
      db.select({ n: sql<number>`count(*)::int` }).from(cards).where(eq(cards.status, "armed")),
      db.select({ at: sql<Date | null>`min(${workerTicks.at})` }).from(workerTicks),
      tickBuckets(db, w),
      verdictBuckets(db, w, null),
      lastTickAt(db),
    ]);

    // Rates are per minute over the range, or over the worker's recorded life when that is shorter.
    const firstAt = firstTick?.at ? new Date(firstTick.at).getTime() : null;
    const spanMin = Math.max(1, (w.to - Math.max(w.from, firstAt ?? w.to)) / 60_000);
    let tickTotal = 0;
    const totals = zero();
    const series = w.buckets.map((b) => {
      const t = ticks.get(b)?.n ?? 0;
      const v = verdicts.get(b) ?? zero();
      tickTotal += t;
      totals.allow += v.allow;
      totals.ask += v.ask;
      totals.refuse += v.refuse;
      return { bucket: iso(b), ticks: t, ...v };
    });
    const rate = (n: number) => Math.round((n / spanMin) * 100) / 100;

    const agentId = process.env.AGENT_ACCOUNT_ID;
    const topicId = process.env.HCS_TOPIC_ID;
    const [agentBalanceHbar, hcsMessages] = await Promise.all([
      agentId
        ? chain
            .accountBalance(agentId)
            .then((t) => t / 1e8)
            .catch(() => null)
        : null,
      topicId ? chain.topicMessageCount(topicId).catch(() => null) : null,
    ]);

    const value = {
      range,
      bucketMs: w.bucketMs,
      from: iso(w.from),
      to: iso(w.to),
      vaults: watched?.n ?? 0,
      armedCards: armed?.n ?? 0,
      ticks: tickTotal,
      ticksPerMin: rate(tickTotal),
      decisions: totals,
      decisionsPerMin: { allow: rate(totals.allow), ask: rate(totals.ask), refuse: rate(totals.refuse) },
      agentBalanceHbar,
      hcsMessages,
      lastTickAt: last,
      series,
    };
    networkCache.set(range, { at: Date.now(), value });
    return value;
  });
};
