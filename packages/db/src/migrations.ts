import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.js";

// Works from both src/ (tsx) and dist/ (node): the drizzle folder is one level up.
export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Rows from the Hedera era carry a Hedera account ID as owner; since Base an owner is an EVM address. Either may be passed for 0003. */
const ACCOUNT_ID = /^(0\.0\.\d+|0x[0-9a-fA-F]{40})$/;

/** Advisory lock key held while migrating, so concurrent runs (api start, pre-deploy, compose) take turns. */
export const MIGRATE_LOCK_KEY = 0x414c544d;

export interface MigrateOptions {
  /** Owner of rows written before per-user vaults (the old OWNER_ACCOUNT_ID). Needed only when such rows exist. */
  legacyOwnerAccountId?: string;
  folder?: string;
}

export async function runMigrations(databaseUrl: string, opts: MigrateOptions = {}): Promise<void> {
  const owner = opts.legacyOwnerAccountId?.trim();
  if (owner && !ACCOUNT_ID.test(owner)) throw new Error(`OWNER_ACCOUNT_ID "${owner}" is not an account ID or address`);
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 15_000,
    // Read by migration 0003 through current_setting('alter.owner_account_id').
    ...(owner ? { options: `-c alter.owner_account_id=${owner}` } : {}),
  });
  try {
    // Drizzle's migrator takes no lock, so the lock and the migration share this one connection.
    const conn = await pool.connect();
    let broken: Error | undefined;
    try {
      await conn.query("select pg_advisory_lock($1)", [MIGRATE_LOCK_KEY]);
      try {
        await migrate(drizzle(conn, { schema }), { migrationsFolder: opts.folder ?? migrationsFolder });
      } finally {
        await conn.query("select pg_advisory_unlock($1)", [MIGRATE_LOCK_KEY]).catch((err: Error) => {
          broken = err;
        });
      }
    } finally {
      conn.release(broken);
    }
  } finally {
    await pool.end();
  }
}
