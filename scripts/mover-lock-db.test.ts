// Acceptance tests, docs/watch/contract.md §12 (mover-lock, database), green at stage 7.
// `cd scripts && npx tsx --test mover-lock-db.test.ts`. Needs the local Postgres (docker compose) for the lock case;
// without one that case skips with a message, and the stage 7 gate runs it with Postgres.
// scripts/mover-lock.ts does not exist until stage 7, so it is loaded at run time and a missing module reads
// "not implemented", never an import error.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import * as alterDb from "@alter/db";

interface MoverLockModule {
  holdMoverLock(databaseUrl: string): Promise<{ release(): Promise<void> }>;
  moverTickLock(databaseUrl: string): { tryLock(): Promise<boolean>; unlock(): Promise<void>; close(): Promise<void> };
}

async function load(): Promise<MoverLockModule> {
  const path = "./mover-lock.js";
  try {
    return (await import(path)) as MoverLockModule;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" || /Cannot find module/.test(String(e))) {
      throw new Error("not implemented: scripts/mover-lock.ts (contract §9, stage 7)");
    }
    throw e;
  }
}

/** 0x414c4d56 ("ALMV"): pg_advisory_lock(bigint) shows it in pg_locks as classid 0, objid 0x414c4d56, objsubid 1. */
const KEY = 0x414c4d56;

test("MOVER_LOCK_KEY is 0x414c4d56, exported from @alter/db", () => {
  const key = (alterDb as Record<string, unknown>).MOVER_LOCK_KEY;
  if (key === undefined) throw new Error("not implemented: MOVER_LOCK_KEY in @alter/db (contract §3, stage 6)");
  assert.equal(key, KEY);
});

test("holdMoverLock and moverTickLock take the same Postgres lock: the follower's tick is refused while a run holds it", async (t) => {
  const m = await load();
  let tdb: alterDb.TestDatabase;
  try {
    tdb = await alterDb.createTestDatabase({ migrate: false });
  } catch (e) {
    t.skip(`no local Postgres (${(e as Error).message}); the stage 7 gate runs this with docker compose up postgres`);
    return;
  }
  const held = await m.holdMoverLock(tdb.url);
  const tick = m.moverTickLock(tdb.url);
  try {
    // The manual run's lock is MOVER_LOCK_KEY itself, on a session-level advisory lock.
    const { rows } = await tdb.pool.query(
      "select count(*)::int as n from pg_locks l join pg_database d on d.oid = l.database " +
        "where l.locktype = 'advisory' and d.datname = current_database() and l.classid = 0 and l.objid = $1 and l.objsubid = 1 and l.granted",
      [KEY],
    );
    assert.equal(rows[0].n, 1, "holdMoverLock does not hold pg_advisory_lock(MOVER_LOCK_KEY)");
    assert.equal(await tick.tryLock(), false, "the follower's tick lock was granted while a manual run held MOVER_LOCK");
    await held.release();
    assert.equal(await tick.tryLock(), true, "the follower's tick lock was refused after the manual run released MOVER_LOCK");
    // While the tick holds it, a second tick (another follower) is refused too.
    const other = m.moverTickLock(tdb.url);
    try {
      assert.equal(await other.tryLock(), false);
    } finally {
      await other.close();
    }
    await tick.unlock();
  } finally {
    await held.release().catch(() => {});
    await tick.close().catch(() => {});
    await tdb.drop();
  }
});

test("market-mover.ts --follow wraps each tick in withMoverLock(moverTickLock(...))", () => {
  const src = readFileSync(resolve(import.meta.dirname, "market-mover.ts"), "utf8");
  const uses = /from "\.\/mover-lock\.js"/.test(src) && /\bmoverTickLock\(/.test(src) && /\bwithMoverLock\(/.test(src);
  assert.ok(uses, "not implemented: market-mover.ts --follow takes MOVER_LOCK each tick via withMoverLock(moverTickLock(...)) (contract §9, stage 7)");
});
