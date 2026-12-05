import { randomUUID } from "node:crypto";
import { AGENT_EVENTS_KEEP_MS, type AgentEventDetail, type AgentEventKind, type AgentEventStatus } from "@alter/core";
import { schema, type Db } from "@alter/db";
import { lt } from "drizzle-orm";

const { agentEvents } = schema;

/** Rows per INSERT; a tick rarely writes more than a few dozen. */
const INSERT_CHUNK = 500;
const PRUNE_EVERY_MS = 60_000;

export type TraceEvent = {
  [K in AgentEventKind]: {
    kind: K;
    status: AgentEventStatus;
    /** Null for a global step: it must then carry no owner's data. */
    owner?: string | null;
    vault?: string | null;
    cardId?: string | null;
    ms?: number | null;
    detail: AgentEventDetail<K>;
  };
}[AgentEventKind];

type Row = typeof agentEvents.$inferInsert;

/** JSON-safe copy: bigints become strings, so one odd value never drops the batch. */
const plain = (detail: unknown): Record<string, unknown> =>
  JSON.parse(JSON.stringify(detail, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as Record<string, unknown>;

/** Milliseconds since `started` (a performance.now() reading), rounded. */
export const since = (started: number) => Math.max(0, Math.round(performance.now() - started));

/** Collects one tick's steps in memory and writes them in one batch at the end. Never throws. */
export class Trace {
  readonly tickId = randomUUID();
  private rows: Row[] = [];

  add(e: TraceEvent): void {
    try {
      this.rows.push({
        at: new Date(),
        tickId: this.tickId,
        ownerAccountId: e.owner ?? null,
        vault: e.vault ?? null,
        cardId: e.cardId ?? null,
        kind: e.kind,
        status: e.status,
        ms: e.ms === undefined || e.ms === null ? null : Math.round(e.ms),
        detail: plain(e.detail),
      });
    } catch {
      // A detail that cannot be serialised is dropped; the tick goes on.
    }
  }

  get size(): number {
    return this.rows.length;
  }

  count(kind: AgentEventKind, pred: (detail: Record<string, unknown>) => boolean = () => true): number {
    return this.rows.filter((r) => r.kind === kind && pred(r.detail)).length;
  }

  async flush(db: Db, log: (m: string) => void): Promise<void> {
    const rows = this.rows;
    this.rows = [];
    try {
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) await db.insert(agentEvents).values(rows.slice(i, i + INSERT_CHUNK));
    } catch (err) {
      log(`agent events not written: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

let lastPrune = 0;

/** Delete events older than 3 days, at most once a minute per process. Never throws. */
export async function pruneEvents(db: Db, log: (m: string) => void, now = Date.now()): Promise<void> {
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;
  try {
    await db.delete(agentEvents).where(lt(agentEvents.at, new Date(now - AGENT_EVENTS_KEEP_MS)));
  } catch (err) {
    log(`agent events not pruned: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** For tests: the next pruneEvents call runs whatever the time. */
export const resetPruneClock = () => {
  lastPrune = 0;
};
