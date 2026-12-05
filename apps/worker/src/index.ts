import { loadRootEnv as loadChainEnv, makeClient, networkConfigError } from "@alter/chain";
import { createDb, loadRootEnv, requireDatabaseUrl, schema } from "@alter/db";
import { tick } from "./agent.js";
import { readConfig } from "./config.js";
import { parseIntervalMs, startLoop, type Loop } from "./loop.js";

loadRootEnv();
loadChainEnv();

// Refuse to start when HEDERA_NETWORK and the mirror node URL name different networks.
const networkError = networkConfigError();
if (networkError) {
  console.error(`worker: refusing to start. ${networkError}`);
  process.exit(1);
}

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
  loop = startLoop(async () => {
    const now = new Date();
    await db.db
      .insert(schema.workerStatus)
      .values({ id: 1, lastTickAt: now, detail })
      .onConflictDoUpdate({ target: schema.workerStatus.id, set: { lastTickAt: now, detail } });
  }, intervalMs);
} else {
  const client = makeClient(config.agentId, config.agentKey);
  const deps = { db: db.db, client, config, log };
  log(`worker started: agent ${config.agentId}, wallet ${config.wallet}, topic ${config.topicId}, every ${intervalMs}ms`);
  loop = startLoop(
    () => tick(deps),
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
