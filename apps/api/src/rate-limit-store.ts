import type { Db } from "@alter/db";
import type { FastifyRateLimitStore, FastifyRateLimitStoreCtor } from "@fastify/rate-limit";
import { sql } from "drizzle-orm";

type Callback = Parameters<FastifyRateLimitStore["incr"]>[1];

/** Expired rows removed per sweep, so no request waits on a big delete. */
const SWEEP_LIMIT = 500;

/**
 * A @fastify/rate-limit store on the rate_limits table, so every api replica shares one count.
 * One upsert per request: a fresh or expired key starts a new window at 1, a live one counts up.
 */
export function postgresStore(db: Db, sweepEvery = 100): FastifyRateLimitStoreCtor {
  let calls = 0;
  const sweep = () =>
    db
      .execute(
        sql`DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE reset_at < now() ORDER BY reset_at LIMIT ${SWEEP_LIMIT})`,
      )
      .catch(() => {});

  class PostgresStore implements FastifyRateLimitStore {
    constructor(
      _options: unknown,
      private readonly prefix = "",
    ) {}

    incr(key: string, cb: Callback, timeWindow: number): void {
      const k = `${this.prefix}${key}`;
      db.execute<{ count: number; ttl: number }>(
        sql`INSERT INTO rate_limits (key, count, reset_at) VALUES (${k}, 1, now() + ${Math.trunc(timeWindow)}::int * interval '1 millisecond')
            ON CONFLICT (key) DO UPDATE SET
              count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
              reset_at = CASE WHEN rate_limits.reset_at <= now() THEN excluded.reset_at ELSE rate_limits.reset_at END
            RETURNING count, greatest(0, ceil(extract(epoch FROM reset_at - now()) * 1000))::int AS ttl`,
      ).then(
        ({ rows: [row] }) => cb(null, { current: Number(row!.count), ttl: Number(row!.ttl) }),
        (err: Error) => cb(err),
      );
      if (++calls % sweepEvery === 0) void sweep();
    }

    // The plugin passes the merged limit options with `routeInfo` (the route), which its types leave out.
    child(routeOptions: Parameters<FastifyRateLimitStore["child"]>[0]): FastifyRateLimitStore {
      const { method = "", url = "" } = (routeOptions as { routeInfo?: { method?: string | string[]; url?: string } }).routeInfo ?? {};
      return new PostgresStore(undefined, `${String(method)} ${url}|`);
    }
  }
  return PostgresStore;
}
