import { randomBytes } from "node:crypto";
import pg from "pg";
import { createDb, type DbHandle } from "./client.js";
import { runMigrations, type MigrateOptions } from "./migrations.js";

export interface TestDatabase extends DbHandle {
  url: string;
  /** Close the pool and drop the database. */
  drop(): Promise<void>;
}

/** A fresh, throwaway database on the local Postgres (docker compose), migrated unless `migrate` is false. */
export async function createTestDatabase(opts: MigrateOptions & { migrate?: boolean } = {}): Promise<TestDatabase> {
  const base = process.env.TEST_DATABASE_URL ?? "postgres://alter:alter@127.0.0.1:5432/alter";
  const name = `alter_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${name}`;
  const dropDb = async () => {
    const c = new pg.Client({ connectionString: base });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await c.end();
  };
  if (opts.migrate !== false) {
    try {
      await runMigrations(url.toString(), opts);
    } catch (err) {
      await dropDb().catch(() => {});
      throw err;
    }
  }
  const handle = createDb(url.toString());
  return {
    ...handle,
    url: url.toString(),
    async drop() {
      await handle.close();
      await dropDb();
    },
  };
}
