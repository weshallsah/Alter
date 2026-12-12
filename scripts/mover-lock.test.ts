// Acceptance tests, docs/watch/contract.md §12 (mover-lock), green at stage 7.
// `cd scripts && npx tsx --test mover-lock.test.ts`. scripts/mover-lock.ts does not exist until stage 7, so the
// module is loaded at run time and a missing module reads "not implemented", never an import error.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

type Plan = { lock: false } | { lock: true } | { refuse: string };
interface MoverLockModule {
  MOVER_LOCK_TIMEOUT: string;
  NO_DATABASE_URL: string;
  moverLockPlan(o: { databaseUrl: string | undefined; dryRun: boolean }): Plan;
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

test("moverLockPlan: a dry run needs no lock; a sending run takes the lock; a sending run without DATABASE_URL is refused", async () => {
  const m = await load();
  assert.equal(m.MOVER_LOCK_TIMEOUT, "90s");
  assert.equal(m.NO_DATABASE_URL, "Set DATABASE_URL: a run that sends with the mover key must hold MOVER_LOCK.");
  assert.deepEqual(m.moverLockPlan({ databaseUrl: undefined, dryRun: true }), { lock: false });
  assert.deepEqual(m.moverLockPlan({ databaseUrl: "postgres://x", dryRun: true }), { lock: false });
  assert.deepEqual(m.moverLockPlan({ databaseUrl: "postgres://x", dryRun: false }), { lock: true });
  assert.deepEqual(m.moverLockPlan({ databaseUrl: undefined, dryRun: false }), { refuse: m.NO_DATABASE_URL });
  assert.deepEqual(m.moverLockPlan({ databaseUrl: "", dryRun: false }), { refuse: m.NO_DATABASE_URL });
});

test("every tool that sends with the mover key imports mover-lock and takes MOVER_LOCK", () => {
  for (const file of ["market-mover.ts", "base-smoke-run.ts", "trade-fight.ts"]) {
    const src = readFileSync(resolve(import.meta.dirname, file), "utf8");
    const uses = /from "\.\/mover-lock\.js"/.test(src) && /\bmoverLockPlan\(/.test(src) && /\bholdMoverLock\(/.test(src);
    assert.ok(uses, `not implemented: ${file} takes MOVER_LOCK via scripts/mover-lock.ts (contract §9, stage 7)`);
  }
});
