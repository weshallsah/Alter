import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.js";
import type { Db } from "./client.js";

// Works from both src/ (tsx) and dist/ (node): the drizzle folder is one level up.
export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

const ACCOUNT_ID = /^0\.0\.\d+$/;

/** Advisory lock key held while migrating, so concurrent runs (api start, pre-deploy, compose) take turns. */
export const MIGRATE_LOCK_KEY = 0x414c544d;

export interface MigrateOptions {
  /** Owner of rows written before per-user vaults (the old OWNER_ACCOUNT_ID). Needed only when such rows exist. */
  legacyOwnerAccountId?: string;
  folder?: string;
}

export async function runMigrations(databaseUrl: string, opts: MigrateOptions = {}): Promise<void> {
  const owner = opts.legacyOwnerAccountId?.trim();
  if (owner && !ACCOUNT_ID.test(owner)) throw new Error(`OWNER_ACCOUNT_ID "${owner}" is not a Hedera account ID`);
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

export interface LegacyVaultOptions {
  ownerAccountId: string;
  /** EVM address or 0.0.x of the vault deployed before per-user vaults (SMART_WALLET_ADDRESS). */
  vault: string;
  mirrorUrl: string;
  fetch?: typeof fetch;
}

/** Insert the vaults row for the pre-existing demo vault, read from the mirror node. Returns false when skipped. */
export async function seedLegacyVault(db: Db, o: LegacyVaultOptions): Promise<boolean> {
  const get = async <T>(path: string): Promise<T> => {
    const res = await (o.fetch ?? fetch)(`${o.mirrorUrl.replace(/\/$/, "")}${path}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`mirror node GET ${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  const account = await get<{ evm_address: string }>(`/api/v1/accounts/${o.ownerAccountId}`);
  const contract = await get<{ contract_id: string; evm_address: string; created_timestamp: string }>(`/api/v1/contracts/${o.vault}`);
  const first = await get<{ results: { hash: string }[] }>(`/api/v1/contracts/${contract.contract_id}/results?order=asc&limit=1`);
  const rows = await db
    .insert(schema.vaults)
    .values({
      ownerAccountId: o.ownerAccountId,
      ownerEvm: account.evm_address.toLowerCase(),
      contractId: contract.contract_id,
      address: contract.evm_address.toLowerCase(),
      deployTx: first.results[0]?.hash ?? contract.created_timestamp,
    })
    .onConflictDoNothing()
    .returning({ id: schema.vaults.id });
  return rows.length > 0;
}
