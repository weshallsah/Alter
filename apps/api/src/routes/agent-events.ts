import {
  AGENT_FEE_HBAR,
  AgentEventsQuerySchema,
  AgentSummaryRangeSchema,
  ErrorCategorySchema,
  type AgentEvent,
  type AgentEventsResponse,
  type AgentSummary,
  type CardEvalOutcome,
  type ErrorCategory,
  type Verdict,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, asc, desc, eq, gt, gte, inArray, lt, max, ne, sql, type SQL } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";

const { agentEvents, cards, decisions, intents } = schema;
type EventRow = typeof agentEvents.$inferSelect;

const STREAM_POLL_MS = 1500;
const STREAM_HEARTBEAT_MS = 15_000;
/** A stream ends after this long; EventSource reconnects with Last-Event-ID, which re-checks the session. */
const STREAM_MAX_MS = 5 * 60_000;
const STREAM_BATCH = 500;
/** Open streams per account on this replica. */
const STREAMS_PER_ACCOUNT = 4;

const SUMMARY_RANGE_MS = { "1h": 3_600_000, "24h": 86_400_000 } as const;
const SummaryQuerySchema = z.object({ range: AgentSummaryRangeSchema.default("1h") });
const StreamQuerySchema = z.object({ since: z.coerce.number().int().min(0).optional() });

/**
 * The caller's own events, plus global ones. A global price read is shown only for a token
 * the caller has a card on, so no one learns which tokens other owners watch.
 */
export function visibleTo(owner: string): SQL {
  return sql`(${agentEvents.ownerAccountId} = ${owner} OR (${agentEvents.ownerAccountId} IS NULL AND (${agentEvents.kind} <> 'price_read'
    OR ${agentEvents.detail}->>'tokenId' IN (SELECT ${cards.action}->>'tokenOut' FROM ${cards} WHERE ${cards.ownerAccountId} = ${owner}))))`;
}

export const toAgentEvent = (r: EventRow): AgentEvent =>
  ({
    id: r.id,
    at: r.at.toISOString(),
    tickId: r.tickId,
    scope: r.ownerAccountId === null ? "global" : "owner",
    vault: r.vault,
    cardId: r.cardId,
    kind: r.kind,
    status: r.status,
    ms: r.ms,
    detail: r.detail,
  }) as AgentEvent;

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));

export const agentEventRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const open = new Map<string, number>();

  /** Newest first. With `since`, the next `limit` events after it, so polling with `cursor` never skips any. */
  app.get("/agent/events", async (req): Promise<AgentEventsResponse> => {
    const owner = requireAccount(deps, req);
    const q = AgentEventsQuerySchema.parse(req.query);
    const db = requireDb(deps);
    const where = and(
      visibleTo(owner),
      q.since !== undefined ? gt(agentEvents.id, q.since) : undefined,
      q.before !== undefined ? lt(agentEvents.id, q.before) : undefined,
      q.kind.length ? inArray(agentEvents.kind, q.kind) : undefined,
    );
    const rows = await db
      .select()
      .from(agentEvents)
      .where(where)
      .orderBy(q.since !== undefined ? asc(agentEvents.id) : desc(agentEvents.id))
      .limit(q.limit);
    if (q.since !== undefined) rows.reverse();
    return { events: rows.map(toAgentEvent), cursor: rows[0]?.id ?? q.since ?? null };
  });

  /** Server-sent events: `agent_event` (id = event id) for each new visible event, `ping` heartbeats. */
  app.get("/agent/stream", async (req, reply) => {
    const owner = requireAccount(deps, req);
    const db = requireDb(deps);
    const q = StreamQuerySchema.parse(req.query);
    if ((open.get(owner) ?? 0) >= STREAMS_PER_ACCOUNT) throw new HttpError(429, "Too many open live views. Close one and try again.");
    const lastEventId = Number(req.headers["last-event-id"]);
    let cursor = q.since ?? (Number.isInteger(lastEventId) && lastEventId >= 0 ? lastEventId : null);
    if (cursor === null) {
      const [row] = await db.select({ id: max(agentEvents.id) }).from(agentEvents);
      cursor = row?.id ?? 0;
    }

    open.set(owner, (open.get(owner) ?? 0) + 1);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const write = (text: string) => {
      if (!raw.writableEnded && !raw.destroyed) raw.write(text);
    };
    write(`retry: 3000\nevent: ready\ndata: ${JSON.stringify({ cursor })}\n\n`);

    let busy = false;
    let closed = false;
    const poll = async () => {
      if (busy || closed) return;
      busy = true;
      try {
        const rows = await db
          .select()
          .from(agentEvents)
          .where(and(visibleTo(owner), gt(agentEvents.id, cursor!)))
          .orderBy(asc(agentEvents.id))
          .limit(STREAM_BATCH);
        for (const r of rows) {
          if (closed) break;
          write(`id: ${r.id}\nevent: agent_event\ndata: ${JSON.stringify(toAgentEvent(r))}\n\n`);
          cursor = r.id;
        }
      } catch (err) {
        req.log.warn({ err }, "agent stream poll failed");
      } finally {
        busy = false;
      }
    };
    const pollTimer = setInterval(() => void poll(), deps.agentStreamPollMs ?? STREAM_POLL_MS);
    const pingTimer = setInterval(() => write(`event: ping\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`), deps.agentStreamHeartbeatMs ?? STREAM_HEARTBEAT_MS);
    const endTimer = setTimeout(() => finish(), deps.agentStreamMaxMs ?? STREAM_MAX_MS);
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      clearTimeout(endTimer);
      const left = (open.get(owner) ?? 1) - 1;
      if (left > 0) open.set(owner, left);
      else open.delete(owner);
      if (!raw.writableEnded) raw.end();
    };
    raw.on("close", finish);
    void poll();
  });

  /** Totals over the range, from the caller's own events and the global tick steps. */
  app.get("/agent/summary", async (req): Promise<AgentSummary> => {
    const owner = requireAccount(deps, req);
    const { range } = SummaryQuerySchema.parse(req.query);
    const db = requireDb(deps);
    const now = Date.now();
    const from = new Date(now - SUMMARY_RANGE_MS[range]);
    const inRange = and(visibleTo(owner), gte(agentEvents.at, from));
    const k = (kind: string) => sql`${agentEvents.kind} = ${kind}`;
    const st = (status: string) => sql`${agentEvents.status} = ${status}`;
    const d = (field: string) => sql`${agentEvents.detail}->>${field}`;
    const n = (cond: SQL) => sql<number>`count(*) FILTER (WHERE ${cond})`.mapWith(Number);
    const mirror = sql`${agentEvents.kind} IN ('price_read', 'vault_read')`;
    const ran = sql`${k("tick_end")} AND ${agentEvents.status} <> 'skip'`;

    const [[t], errorRows, myCards, lastEvals, lastTriggers, lastDecisions, lastIntents] = await Promise.all([
      db
        .select({
          ticks: n(ran),
          skipped: n(sql`${k("tick_end")} AND ${st("skip")}`),
          p50: sql<number | null>`percentile_cont(0.5) WITHIN GROUP (ORDER BY ${agentEvents.ms}) FILTER (WHERE ${ran})`,
          p95: sql<number | null>`percentile_cont(0.95) WITHIN GROUP (ORDER BY ${agentEvents.ms}) FILTER (WHERE ${ran})`,
          firstTick: sql<string | null>`min(${agentEvents.at}) FILTER (WHERE ${ran})`,
          lastTick: sql<string | null>`max(${agentEvents.at}) FILTER (WHERE ${k("tick_end")})`,
          mirror: n(mirror),
          mirrorFailed: n(sql`${mirror} AND ${st("fail")}`),
          mirrorP95: sql<number | null>`percentile_cont(0.95) WITHIN GROUP (ORDER BY ${agentEvents.ms}) FILTER (WHERE ${mirror})`,
          evals: n(k("card_eval")),
          triggers: n(sql`${k("card_eval")} AND ${d("outcome")} = 'trigger'`),
          allow: n(sql`${k("decision")} AND ${d("verdict")} = 'allow'`),
          ask: n(sql`${k("decision")} AND ${d("verdict")} = 'ask'`),
          refuse: n(sql`${k("decision")} AND ${d("verdict")} = 'refuse'`),
          swapsSent: n(sql`${k("swap_sent")} AND ${d("txId")} IS NOT NULL`),
          swapsOk: n(sql`${k("swap_sent")} AND ${st("ok")}`),
          swapsFailed: n(sql`${k("swap_sent")} AND ${st("fail")}`),
          swapsUnknown: n(sql`${k("swap_sent")} AND ${st("skip")}`),
          schedCreated: n(sql`${k("schedule_created")} AND ${st("ok")}`),
          schedDeleted: n(sql`${k("schedule_deleted")} AND ${st("ok")}`),
          schedFailed: n(sql`${agentEvents.kind} IN ('schedule_created', 'schedule_deleted') AND ${st("fail")}`),
          hcsOk: n(sql`${k("hcs_write")} AND ${st("ok")}`),
          hcsFailed: n(sql`${k("hcs_write")} AND ${st("fail")}`),
        })
        .from(agentEvents)
        .where(inRange),
      db
        .select({ category: sql<string>`${d("category")}`, n: sql<number>`count(*)`.mapWith(Number) })
        .from(agentEvents)
        .where(and(inRange, eq(agentEvents.kind, "error")))
        .groupBy(sql`1`),
      db
        .select()
        .from(cards)
        .where(and(eq(cards.ownerAccountId, owner), ne(cards.status, "rejected")))
        .orderBy(desc(cards.createdAt)),
      db
        .selectDistinctOn([agentEvents.cardId], { cardId: agentEvents.cardId, at: agentEvents.at, outcome: sql<string>`${d("outcome")}` })
        .from(agentEvents)
        .where(and(eq(agentEvents.ownerAccountId, owner), eq(agentEvents.kind, "card_eval")))
        .orderBy(agentEvents.cardId, desc(agentEvents.id)),
      db
        .selectDistinctOn([agentEvents.cardId], { cardId: agentEvents.cardId, at: agentEvents.at })
        .from(agentEvents)
        .where(and(eq(agentEvents.ownerAccountId, owner), eq(agentEvents.kind, "card_eval"), sql`${d("outcome")} = 'trigger'`))
        .orderBy(agentEvents.cardId, desc(agentEvents.id)),
      db
        .selectDistinctOn([intents.cardId], { cardId: intents.cardId, at: decisions.createdAt, verdict: decisions.verdict, rule: decisions.failedCheck })
        .from(decisions)
        .innerJoin(intents, eq(decisions.intentId, intents.id))
        .innerJoin(cards, eq(intents.cardId, cards.id))
        .where(and(eq(cards.ownerAccountId, owner), eq(decisions.event, "evaluated")))
        .orderBy(intents.cardId, desc(decisions.id)),
      db
        .select({ cardId: intents.cardId, at: sql<string>`max(${intents.createdAt})` })
        .from(intents)
        .innerJoin(cards, eq(intents.cardId, cards.id))
        .where(eq(cards.ownerAccountId, owner))
        .groupBy(intents.cardId),
    ]);

    const errors = Object.fromEntries(ErrorCategorySchema.options.map((c) => [c, 0])) as Record<ErrorCategory, number>;
    for (const r of errorRows) {
      const c = ErrorCategorySchema.safeParse(r.category);
      errors[c.success ? c.data : "other"] += r.n;
    }

    const firstTick = t?.firstTick ? new Date(t.firstTick).getTime() : now;
    const spanMin = Math.max(1, (now - Math.max(from.getTime(), firstTick)) / 60_000);
    const ticks = t?.ticks ?? 0;
    const hcsAttempts = (t?.hcsOk ?? 0) + (t?.hcsFailed ?? 0);
    const fees =
      hcsAttempts * AGENT_FEE_HBAR.hcs + (t?.swapsSent ?? 0) * AGENT_FEE_HBAR.swap + ((t?.schedCreated ?? 0) + (t?.schedDeleted ?? 0)) * AGENT_FEE_HBAR.schedule;

    const byCard = <T extends { cardId: string | null }>(rows: T[]) => new Map(rows.map((r) => [r.cardId, r]));
    const evals = byCard(lastEvals);
    const triggers = byCard(lastTriggers);
    const decided = byCard(lastDecisions);
    const lastIntent = byCard(lastIntents);

    return {
      range,
      from: from.toISOString(),
      to: new Date(now).toISOString(),
      ticks: {
        count: ticks,
        perMin: Math.round((ticks / spanMin) * 100) / 100,
        p50Ms: num(t?.p50),
        p95Ms: num(t?.p95),
        lastAt: iso(t?.lastTick),
        skipped: t?.skipped ?? 0,
      },
      mirrorReads: { count: t?.mirror ?? 0, failed: t?.mirrorFailed ?? 0, p95Ms: num(t?.mirrorP95) },
      cardsEvaluated: t?.evals ?? 0,
      triggers: t?.triggers ?? 0,
      decisions: { allow: t?.allow ?? 0, ask: t?.ask ?? 0, refuse: t?.refuse ?? 0 },
      swaps: { sent: t?.swapsSent ?? 0, ok: t?.swapsOk ?? 0, failed: t?.swapsFailed ?? 0, unknown: t?.swapsUnknown ?? 0 },
      schedules: { created: t?.schedCreated ?? 0, deleted: t?.schedDeleted ?? 0, failed: t?.schedFailed ?? 0 },
      hcs: { writes: t?.hcsOk ?? 0, failures: t?.hcsFailed ?? 0 },
      feesHbar: Math.round(fees * 1e6) / 1e6,
      errors,
      cards: myCards.map((c) => {
        const last = lastIntent.get(c.id)?.at;
        const sinceMin = last ? (now - new Date(last).getTime()) / 60_000 : Infinity;
        const decision = decided.get(c.id);
        return {
          id: c.id,
          tokenId: c.action.tokenOut,
          status: c.status,
          lastEvalAt: iso(evals.get(c.id)?.at),
          lastOutcome: (evals.get(c.id)?.outcome as CardEvalOutcome | undefined) ?? null,
          lastTriggerAt: iso(triggers.get(c.id)?.at),
          lastDecision: decision ? { at: decision.at.toISOString(), verdict: decision.verdict as Verdict, rule: decision.rule } : null,
          cooldownLeftMin: Math.max(0, Math.round((c.conditions.minMinutesSinceLastTrade - sinceMin) * 10) / 10),
        };
      }),
    };
  });
};
