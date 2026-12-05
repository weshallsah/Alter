import { makeClient } from "@alter/chain";
import { exitIfMissingInProduction, loadRootEnv } from "@alter/chain/node-env";
import { createDb, requireDatabaseUrl, schema } from "@alter/db";
import { tick } from "./agent.js";
import { NEEDED, readConfig } from "./config.js";
import { parseIntervalMs, startLoop, type Loop } from "./loop.js";
import { recordTick } from "./ticks.js";

loadRootEnv();
// In production an unconfigured worker exits instead of idling.
exitIfMissingInProduction("worker", ["DATABASE_URL", ...NEEDED]);

const intervalMs = parseIntervalMs(process.env.WORKER_INTERVAL_MS);
const db = createDb(requireDatabaseUrl());

if (!(await db.ping())) {
  console.error("worker: cannot reach the database");
  await db.close();
  process.exit(1);
}

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const config = readConfig();

let loop: Loop;
if ("missing" in config) {
  // Still runs (so `docker compose up` works from a clean clone), but does nothing on Hedera.
  log(`worker idle: not configured, missing ${config.missing.join(", ")}`);
  const detail = { configured: false, missing: config.missing };
  loop = startLoop(
    () =>
      recordTick(
        db.db,
        async () => {
          const now = new Date();
          await db.db
            .insert(schema.workerStatus)
            .values({ id: 1, lastTickAt: now, detail })
            .onConflictDoUpdate({ target: schema.workerStatus.id, set: { lastTickAt: now, detail } });
        },
        { log },
      ),
    intervalMs,
  );
} else {
  const client = makeClient(config.agentId, config.agentKey);
  const deps = { db: db.db, client, config, log };
  log(`worker started: agent ${config.agentId}, topic ${config.topicId}, every ${intervalMs}ms`);
  loop = startLoop(
    () => recordTick(db.db, () => tick(deps), { log }),
    intervalMs,
    (err) => log(`tick failed: ${err instanceof Error ? err.message : String(err)}`),
  );
}

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`worker stopping (${signal})`);
  await loop.stop();
  await db.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
