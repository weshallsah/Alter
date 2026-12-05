import { schema, type Db } from "@alter/db";
import { count, gt, lt, max } from "drizzle-orm";

const { decisions, workerTicks } = schema;

export const TICK_HISTORY_MS = 7 * 86_400_000;

export interface TickSummary {
  vaultsRead: number;
  /** A card or vault that failed inside an otherwise finished tick. */
  error?: string | null;
  /** Another worker held the tick lock, so nothing ran. */
  skipped?: boolean;
}

/**
 * Run one tick and write a worker_ticks row for it, also when it throws (the error is
 * rethrown after the row is written). Decisions are counted by id, so clocks never matter.
 */
function errorText(failure: unknown, summary: TickSummary | void): string | null {
  const text = failure !== null ? (failure instanceof Error ? failure.message : String(failure)) : (summary?.error ?? null);
  return text === null ? null : text.slice(0, 500);
}

export async function recordTick(
  db: Db,
  run: () => Promise<TickSummary | void>,
  opts: { now?: () => Date; log?: (m: string) => void } = {},
): Promise<void> {
  const now = opts.now ?? (() => new Date());
  const at = now();
  const started = performance.now();
  let lastId = 0;
  try {
    const [row] = await db.select({ id: max(decisions.id) }).from(decisions);
    lastId = row?.id ?? 0;
  } catch {
    // The tick below reports the database error.
  }

  let summary: TickSummary | void = undefined;
  let failure: unknown = null;
  try {
    summary = await run();
  } catch (err) {
    failure = err;
  }

  // The worker holding the lock writes the row for this tick.
  if (failure === null && summary?.skipped) return;
  try {
    const [made] = await db.select({ n: count() }).from(decisions).where(gt(decisions.id, lastId));
    await db.insert(workerTicks).values({
      at,
      durationMs: Math.max(0, Math.round(performance.now() - started)),
      vaultsRead: summary?.vaultsRead ?? 0,
      decisions: made?.n ?? 0,
      error: errorText(failure, summary),
    });
    await db.delete(workerTicks).where(lt(workerTicks.at, new Date(at.getTime() - TICK_HISTORY_MS)));
  } catch (err) {
    opts.log?.(`tick row not written: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (failure !== null) throw failure;
}
