import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export function createDb(databaseUrl: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 20, connectionTimeoutMillis: 10_000 });
  // An idle client losing its connection must not crash the process.
  pool.on("error", (err) => console.error("postgres pool error:", err.message));
  const db = drizzle(pool, { schema });

  return {
    db,
    pool,
    /** True when the database answers a trivial query. Never throws. */
    async ping(): Promise<boolean> {
      try {
        await pool.query("select 1");
        return true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  };
}

export type DbHandle = ReturnType<typeof createDb>;
export type Db = DbHandle["db"];
