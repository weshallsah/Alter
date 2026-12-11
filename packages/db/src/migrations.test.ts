import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { migrationsFolder, runMigrations } from "./migrations.js";
import { createTestDatabase, type TestDatabase } from "./testing.js";

const OWNER = "0x00000000000000000000000000000000000000b0";
const TOKEN = "0x1234567890abcdef1234567890abcdef12345678";
/** The migrations of the Hedera era: everything up to, not including, the Base migration. */
const beforeBase = () => folderBefore("0018");

/** A copy of the migrations folder that stops before migration `tag` (e.g. "0003" keeps 0000 to 0002). */
function folderBefore(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), "alter-migrations-"));
  cpSync(migrationsFolder, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < tag);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}
const folderBeforeOwners = () => folderBefore("0003");
const LATEST = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")).entries.length as number;
/** Migrations applied when the run stops before the Base migration. */
const LATEST_BEFORE_BASE = 18;

const appliedCount = async (t: TestDatabase) =>
  (await t.pool.query(`SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY id`)).rows.length;
const hasEvidence = async (t: TestDatabase) =>
  (await t.pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'cards' AND column_name = 'evidence'`)).rowCount === 1;

async function seedOldRows(t: TestDatabase) {
  await t.pool.query(
    `INSERT INTO charters (version, hash, statement, allowed_tokens, banned_tokens, max_trade_amount, daily_cap_amount, max_slippage_bps)
     VALUES (1, 'h1', 'old', ARRAY['${TOKEN}'], ARRAY[]::text[], 2, 10, 100)`,
  );
  const card = await t.pool.query(
    `INSERT INTO cards (source_text, conditions, action, status) VALUES ('buy the dip', '{}', '{"tokenOut":"${TOKEN}","sizeAmount":2}', 'armed') RETURNING id`,
  );
  const intent = await t.pool.query(
    `INSERT INTO intents (card_id, token_in, token_out, amount_in, expected_slippage_bps, hash, reason)
     VALUES ($1, 'ETH', '${TOKEN}', 2, 50, 'ih', 'dip') RETURNING id`,
    [card.rows[0].id],
  );
  await t.pool.query(`INSERT INTO approvals (intent_id) VALUES ($1)`, [intent.rows[0].id]);
  await t.pool.query(
    `INSERT INTO decisions (intent_id, verdict, checks, charter_hash, explanation) VALUES ($1, 'ask', '[]', 'h1', 'over limit')`,
    [intent.rows[0].id],
  );
}

const card = (owner: string, status = "armed") =>
  `INSERT INTO cards (owner_account_id, source_text, conditions, action, status)
   VALUES ('${owner}', 's', '{}', '{"tokenOut":"${TOKEN}","sizeAmount":1}', '${status}')`;

async function countTestDbs(): Promise<number> {
  const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgres://alter:alter@127.0.0.1:5432/alter" });
  await c.connect();
  try {
    const { rows } = await c.query(`SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'alter_test_%'`);
    return rows[0].n as number;
  } finally {
    await c.end();
  }
}

let db: TestDatabase | undefined;
afterEach(async () => {
  await db?.drop();
  db = undefined;
});

describe("migration 0003 on a fresh database", () => {
  it("creates vaults, sessions and auth_nonces and scopes uniqueness per owner", async () => {
    db = await createTestDatabase();
    const tables = await db.pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
    expect(tables.rows.map((r) => r.table_name)).toEqual(expect.arrayContaining(["vaults", "sessions", "auth_nonces"]));

    await db.pool.query(card("0x0000000000000000000000000000000000000001"));
    await db.pool.query(card("0x0000000000000000000000000000000000000002"));
    // Since 0013 an owner may arm several cards on one token (a buy and a sell, say); the index only speeds the lookup.
    await db.pool.query(card("0x0000000000000000000000000000000000000001"));
    const idx = await db.pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'cards_owner_armed_token'`);
    expect(idx.rows[0].indexdef).not.toMatch(/UNIQUE/);
    await db.pool.query(card("0x0000000000000000000000000000000000000001", "paused"));
    await db.pool.query(card("0x0000000000000000000000000000000000000001", "pending_allow"));

    const charter = (owner: string) =>
      `INSERT INTO charters (owner_account_id, version, hash, statement, allowed_tokens, banned_tokens, max_trade_amount, daily_cap_amount, max_slippage_bps)
       VALUES ('${owner}', 1, 'h', 's', ARRAY[]::text[], ARRAY[]::text[], 1, 1, 100)`;
    await db.pool.query(charter("0x0000000000000000000000000000000000000001"));
    await db.pool.query(charter("0x0000000000000000000000000000000000000002"));
    await expect(db.pool.query(charter("0x0000000000000000000000000000000000000001"))).rejects.toThrow(/charters_owner_version_unique/);
  });

  it("keeps decisions append-only", async () => {
    db = await createTestDatabase();
    const c = await db.pool.query(`${card("0x0000000000000000000000000000000000000001")} RETURNING id`);
    const i = await db.pool.query(
      `INSERT INTO intents (card_id, token_in, token_out, amount_in, expected_slippage_bps, hash, reason)
       VALUES ($1, 'ETH', '${TOKEN}', 1, 1, 'h', 'r') RETURNING id`,
      [c.rows[0].id],
    );
    await db.pool.query(`INSERT INTO decisions (intent_id, verdict, checks, charter_hash, explanation) VALUES ($1, 'allow', '[]', 'h', 'e')`, [
      i.rows[0].id,
    ]);
    await expect(db.pool.query(`UPDATE decisions SET explanation = 'x'`)).rejects.toThrow(/append-only/);
    // No exception any more: the HCS sequence is gone, so nothing may be changed, whatever the column.
    await expect(db.pool.query(`UPDATE decisions SET tx_id = '0xabc'`)).rejects.toThrow(/append-only/);
    expect((await db.pool.query(`SELECT tx_id, explanation FROM decisions`)).rows).toEqual([{ tx_id: null, explanation: "e" }]);
    await expect(db.pool.query(`DELETE FROM decisions`)).rejects.toThrow(/append-only/);
    await expect(db.pool.query(`TRUNCATE decisions CASCADE`)).rejects.toThrow(/append-only/);
  });
});

describe("migration 0003 on a database with rows from before per-user vaults", () => {
  it("backfills every row with the old owner", async () => {
    db = await createTestDatabase({ folder: folderBeforeOwners() });
    await seedOldRows(db);
    await runMigrations(db.url, { legacyOwnerAccountId: OWNER, folder: beforeBase() });
    for (const table of ["charters", "cards", "approvals"]) {
      const { rows } = await db.pool.query(`SELECT DISTINCT owner_account_id FROM ${table}`);
      expect(rows).toEqual([{ owner_account_id: OWNER }]);
    }
    const decisions = await db.pool.query(`SELECT count(*)::int AS n FROM decisions`);
    expect(decisions.rows[0].n).toBe(1);
  });

  it("refuses to run without OWNER_ACCOUNT_ID and leaves the old schema untouched", async () => {
    db = await createTestDatabase({ folder: folderBeforeOwners() });
    await seedOldRows(db);
    await expect(runMigrations(db.url, { folder: beforeBase() })).rejects.toThrow(/set OWNER_ACCOUNT_ID/);
    const col = await db.pool.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'cards' AND column_name = 'owner_account_id'`,
    );
    expect(col.rowCount).toBe(0);
    await runMigrations(db.url, { legacyOwnerAccountId: OWNER, folder: beforeBase() });
    const { rows } = await db.pool.query(`SELECT owner_account_id FROM cards`);
    expect(rows).toEqual([{ owner_account_id: OWNER }]);
  });

  it("rejects an owner that is not an account ID", async () => {
    await expect(runMigrations("postgres://unused", { legacyOwnerAccountId: "x -c evil=1" })).rejects.toThrow(/is not an account ID or address/);
  });
});

describe("migration 0004 (card evidence)", () => {
  it("is part of a fresh migrate", async () => {
    db = await createTestDatabase();
    expect(await hasEvidence(db)).toBe(true);
    expect(await appliedCount(db)).toBe(LATEST);
  });

  it("applies alone on a database already at 0003_owners, keeping its rows", async () => {
    db = await createTestDatabase({ folder: folderBefore("0004") });
    expect(await appliedCount(db)).toBe(4);
    expect(await hasEvidence(db)).toBe(false);
    const c = await db.pool.query(`${card("0x0000000000000000000000000000000000000001")} RETURNING id`);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
    expect(await hasEvidence(db)).toBe(true);
    const { rows } = await db.pool.query(`SELECT id, owner_account_id, status, evidence FROM cards`);
    expect(rows).toEqual([{ id: c.rows[0].id, owner_account_id: "0x0000000000000000000000000000000000000001", status: "armed", evidence: null }]);
    await db.pool.query(`UPDATE cards SET evidence = '{"supportingTrades":3}' WHERE id = $1`, [c.rows[0].id]);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
  });

  it("goes from before per-user vaults straight to the latest", async () => {
    db = await createTestDatabase({ folder: folderBeforeOwners() });
    await seedOldRows(db);
    await runMigrations(db.url, { legacyOwnerAccountId: OWNER, folder: beforeBase() });
    expect(await hasEvidence(db)).toBe(true);
    const { rows } = await db.pool.query(`SELECT owner_account_id, evidence FROM cards`);
    expect(rows).toEqual([{ owner_account_id: OWNER, evidence: null }]);
  });
});

const tickIndex = async (t: TestDatabase) =>
  (await t.pool.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'worker_ticks' AND indexname = 'worker_ticks_at'`)).rows;

describe("migration 0005 (worker ticks)", () => {
  it("creates worker_ticks with its index on a fresh database", async () => {
    db = await createTestDatabase();
    expect(await appliedCount(db)).toBe(LATEST);
    expect(await tickIndex(db)).toHaveLength(1);
    await db.pool.query(`INSERT INTO worker_ticks (at, duration_ms, vaults_read, decisions) VALUES (now(), 120, 2, 1)`);
    await db.pool.query(`INSERT INTO worker_ticks (at, duration_ms, vaults_read, decisions, error) VALUES (now(), 40, 0, 0, 'mirror down')`);
    const { rows } = await db.pool.query(`SELECT duration_ms, vaults_read, decisions, error FROM worker_ticks ORDER BY id`);
    expect(rows).toEqual([
      { duration_ms: 120, vaults_read: 2, decisions: 1, error: null },
      { duration_ms: 40, vaults_read: 0, decisions: 0, error: "mirror down" },
    ]);
    await expect(db.pool.query(`INSERT INTO worker_ticks (at, duration_ms, vaults_read) VALUES (now(), 1, 1)`)).rejects.toThrow(/decisions/);
  });

  it("applies alone on a database already at 0004, keeping its rows", async () => {
    db = await createTestDatabase({ folder: folderBefore("0005") });
    expect(await appliedCount(db)).toBe(5);
    expect(await tickIndex(db)).toHaveLength(0);
    const c = await db.pool.query(`${card("0x0000000000000000000000000000000000000001")} RETURNING id`);
    await db.pool.query(`UPDATE cards SET evidence = '{"supportingTrades":3}' WHERE id = $1`, [c.rows[0].id]);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
    expect(await tickIndex(db)).toHaveLength(1);
    const { rows } = await db.pool.query(`SELECT owner_account_id, evidence FROM cards`);
    expect(rows).toEqual([{ owner_account_id: "0x0000000000000000000000000000000000000001", evidence: { supportingTrades: 3 } }]);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
  });
});

const vault = (owner: string, evm: string) =>
  `INSERT INTO vaults (owner_account_id, owner_evm, contract_id, address, deploy_tx) VALUES ('${owner}', '${evm}', '0x0000000000000000000000000000000000000009', '0x9', '0x1')`;
const EVM = "0x00000000000000000000000000000000000000a1";

describe("migration 0006 (one vault per owner EVM address)", () => {
  it("refuses a second vault for the same EVM address", async () => {
    db = await createTestDatabase();
    await db.pool.query(vault("0x0000000000000000000000000000000000000001", EVM));
    await expect(db.pool.query(vault("0x0000000000000000000000000000000000000002", EVM))).rejects.toThrow(/vaults_owner_evm_unique/);
  });

  it("applies on a database at 0005 with distinct owners, keeping its rows", async () => {
    db = await createTestDatabase({ folder: folderBefore("0006") });
    await db.pool.query(vault("0x0000000000000000000000000000000000000001", EVM));
    await db.pool.query(vault("0x0000000000000000000000000000000000000002", EVM.replace("a1", "a2")));
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
    expect((await db.pool.query(`SELECT 1 FROM vaults`)).rowCount).toBe(2);
  });

  it("stops with a plain message when two vaults share an EVM address", async () => {
    db = await createTestDatabase({ folder: folderBefore("0006") });
    await db.pool.query(vault("0x0000000000000000000000000000000000000001", EVM));
    await db.pool.query(vault("0x0000000000000000000000000000000000000002", EVM));
    await expect(runMigrations(db.url, { folder: beforeBase() })).rejects.toThrow(/same owner_evm/);
    expect(await appliedCount(db)).toBe(6);
  });
});

describe("migration 0008 (hashed session ids)", () => {
  it("ends every session stored before ids were hashed", async () => {
    db = await createTestDatabase({ folder: folderBefore("0008") });
    await db.pool.query(`INSERT INTO sessions (id, account_id, expires_at) VALUES ('raw-id', '0x0000000000000000000000000000000000000001', now() + interval '1 day')`);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
    expect((await db.pool.query(`SELECT 1 FROM sessions`)).rowCount).toBe(0);
  });
});

describe("migration 0011 (approval schedule closed)", () => {
  it("leaves only turned-down asks with a schedule open", async () => {
    db = await createTestDatabase({ folder: folderBefore("0011") });
    const c = await db.pool.query(`${card("0x0000000000000000000000000000000000000001")} RETURNING id`);
    const i = await db.pool.query(
      `INSERT INTO intents (card_id, token_in, token_out, amount_in, expected_slippage_bps, hash, reason)
       VALUES ($1, 'ETH', '${TOKEN}', 1, 1, 'h', 'r') RETURNING id`,
      [c.rows[0].id],
    );
    const add = (status: string, scheduleId: string | null) =>
      db!.pool.query(`INSERT INTO approvals (owner_account_id, intent_id, status, schedule_id, note) VALUES ('0x0000000000000000000000000000000000000001', $1, $2, $3, $4)`, [
        i.rows[0].id,
        status,
        scheduleId,
        `${status}-${scheduleId}`,
      ]);
    await add("approved", "sched-71");
    await add("rejected", "sched-72");
    await add("rejected", null);
    await add("pending", "sched-73");
    await runMigrations(db.url, { folder: beforeBase() });
    const { rows } = await db.pool.query(`SELECT note, schedule_closed_at IS NOT NULL AS closed FROM approvals ORDER BY note`);
    expect(rows).toEqual([
      { note: "approved-sched-71", closed: true },
      { note: "pending-sched-73", closed: false },
      { note: "rejected-null", closed: true },
      { note: "rejected-sched-72", closed: false },
    ]);
  });
});

const eventIndexes = async (t: TestDatabase) =>
  (await t.pool.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'agent_events' AND indexname <> 'agent_events_pkey' ORDER BY indexname`)).rows;

describe("migration 0012 (agent events)", () => {
  it("creates agent_events with its two indexes on a fresh database", async () => {
    db = await createTestDatabase();
    expect(await appliedCount(db)).toBe(LATEST);
    const idx = await eventIndexes(db);
    expect(idx.map((r) => r.indexname)).toEqual(["agent_events_at", "agent_events_owner_at"]);
    expect(idx[0].indexdef).toMatch(/\(at DESC/);
    expect(idx[1].indexdef).toMatch(/\(owner_account_id, at DESC/);
    const tick = "6f9d2b4e-3c1a-4d5e-8f70-1a2b3c4d5e6f";
    await db.pool.query(`INSERT INTO agent_events (tick_id, kind, status, detail) VALUES ($1, 'tick_start', 'ok', '{}')`, [tick]);
    await db.pool.query(
      `INSERT INTO agent_events (tick_id, owner_account_id, vault, kind, status, ms, detail) VALUES ($1, '0x0000000000000000000000000000000000000001', '0xabc', 'vault_read', 'ok', 412, '{"paused":false}')`,
      [tick],
    );
    const { rows } = await db.pool.query(`SELECT owner_account_id, kind, ms, detail, at IS NOT NULL AS has_at FROM agent_events ORDER BY id`);
    expect(rows).toEqual([
      { owner_account_id: null, kind: "tick_start", ms: null, detail: {}, has_at: true },
      { owner_account_id: "0x0000000000000000000000000000000000000001", kind: "vault_read", ms: 412, detail: { paused: false }, has_at: true },
    ]);
    await expect(db.pool.query(`INSERT INTO agent_events (tick_id, kind, status) VALUES ($1, 'lock', 'ok')`, [tick])).rejects.toThrow(/detail/);
  });

  it("applies alone on a database already at 0011, after it in time", async () => {
    const journal = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")).entries as { tag: string; when: number }[];
    const at = journal.findIndex((e) => e.tag === "0012_agent_events");
    expect(journal[at]!.when).toBeGreaterThan(journal[at - 1]!.when);
    db = await createTestDatabase({ folder: folderBefore("0012") });
    expect(await appliedCount(db)).toBe(12);
    expect(await eventIndexes(db)).toHaveLength(0);
    await runMigrations(db.url, { folder: beforeBase() });
    expect(await appliedCount(db)).toBe(LATEST_BEFORE_BASE);
    expect(await eventIndexes(db)).toHaveLength(2);
  });
});

describe("runMigrations under concurrency", () => {
  it("lets four concurrent runs on a fresh database take turns", async () => {
    db = await createTestDatabase({ migrate: false });
    await Promise.all([1, 2, 3, 4].map(() => runMigrations(db!.url)));
    expect(await appliedCount(db)).toBe(LATEST);
  });
});

describe("createTestDatabase", () => {
  it("drops its database when migrating fails", async () => {
    const before = await countTestDbs();
    await expect(createTestDatabase({ legacyOwnerAccountId: "not-an-id" })).rejects.toThrow(/is not an account ID or address/);
    const broken = folderBefore("9999");
    writeFileSync(join(broken, "0000_init.sql"), "SELECT broken syntax here;");
    await expect(createTestDatabase({ folder: broken })).rejects.toThrow();
    expect(await countTestDbs()).toBe(before);
  });
});

describe("migration 0018 (Base Sepolia)", () => {
  const intentOf = async (t: TestDatabase) => {
    const c = await t.pool.query(`${card(OWNER)} RETURNING id`);
    const i = await t.pool.query(
      `INSERT INTO intents (card_id, token_in, token_out, amount_in, expected_slippage_bps, hash, reason)
       VALUES ($1, 'ETH', '${TOKEN}', 1, 1, 'h', 'r') RETURNING id`,
      [c.rows[0].id],
    );
    return i.rows[0].id as string;
  };
  const columns = async (t: TestDatabase, table: string) =>
    (await t.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [table])).rows.map((r) => r.column_name as string);

  it("drops the Hedera columns, adds approvals.expires_at and renames reserve_hbar on a fresh database", async () => {
    db = await createTestDatabase();
    expect(await appliedCount(db)).toBe(LATEST);
    for (const table of ["charters", "decisions", "proposals"]) expect(await columns(db, table)).not.toContain("hcs_sequence");
    const approvals = await columns(db, "approvals");
    expect(approvals).toEqual(expect.arrayContaining(["expires_at", "logged_at", "min_amount_out"]));
    expect(approvals).not.toContain("schedule_id");
    expect(approvals).not.toContain("schedule_closed_at");
    const prices = await columns(db, "price_points");
    expect(prices).toContain("reserve_eth");
    expect(prices).not.toContain("reserve_hbar");
  });

  it("defaults an approval's expiry to 30 minutes after it is made", async () => {
    db = await createTestDatabase();
    await db.pool.query(`INSERT INTO approvals (owner_account_id, intent_id) VALUES ($1, $2)`, [OWNER, await intentOf(db)]);
    const { rows } = await db.pool.query(
      `SELECT extract(epoch FROM (expires_at - created_at)) AS secs FROM approvals`,
    );
    expect(Math.round(Number(rows[0].secs) / 60)).toBe(30);
  });

  it("clears the Hedera-era rows (decisions included) and keeps decisions append-only afterwards", async () => {
    db = await createTestDatabase({ folder: beforeBase() });
    const intent = await intentOf(db);
    await db.pool.query(`INSERT INTO approvals (owner_account_id, intent_id, schedule_id) VALUES ($1, $2, 'sched-1')`, [OWNER, intent]);
    await db.pool.query(`INSERT INTO decisions (intent_id, verdict, checks, charter_hash, explanation, hcs_sequence) VALUES ($1, 'ask', '[]', 'h', 'e', 4)`, [intent]);
    await db.pool.query(`INSERT INTO sessions (id, account_id, expires_at) VALUES ('s', $1, now() + interval '1 day')`, [OWNER]);
    await db.pool.query(`INSERT INTO price_points (token_id, price, reserve_hbar, reserve_token) VALUES ($1, 1, '5', '5')`, [TOKEN]);
    await runMigrations(db.url);
    expect(await appliedCount(db)).toBe(LATEST);
    for (const table of ["decisions", "approvals", "intents", "cards", "charters", "vaults", "sessions", "price_points"]) {
      expect((await db.pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    }
    const again = await intentOf(db);
    await db.pool.query(`INSERT INTO decisions (intent_id, verdict, checks, charter_hash, explanation) VALUES ($1, 'allow', '[]', 'h', 'e')`, [again]);
    await expect(db.pool.query(`DELETE FROM decisions`)).rejects.toThrow(/append-only/);
    await expect(db.pool.query(`TRUNCATE decisions CASCADE`)).rejects.toThrow(/append-only/);
  });
});
