import { createDb, loadRootEnv, requireDatabaseUrl } from "@alter/db";
import { parseIntervalMs, startLoop } from "./loop.js";

loadRootEnv();

const intervalMs = parseIntervalMs(process.env.WORKER_INTERVAL_MS);
const db = createDb(requireDatabaseUrl());

if (!(await db.ping())) {
  console.error("worker: cannot reach the database");
  await db.close();
  process.exit(1);
}
console.log(`worker started, interval ${intervalMs}ms`);

// No trading yet. The agent loop (read cards, build intents, evaluate, act) goes here.
const loop = startLoop(() => {
  console.log("worker tick");
}, intervalMs);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`worker stopping (${signal})`);
  await loop.stop();
  await db.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
