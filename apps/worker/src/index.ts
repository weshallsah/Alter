import { makeWalletClient, NoPoolError, readPoolPrices } from "@alter/chain";
import { exitIfMissingInProduction, loadRootEnv } from "@alter/chain/node-env";
import { createDb, readRecordedPrices, requireDatabaseUrl, schema } from "@alter/db";
import { tick } from "./agent.js";
import { NEEDED, readConfig, readListedTokens } from "./config.js";
import { parseIntervalMs, startLoop, type Loop } from "./loop.js";
import { recordTick } from "./ticks.js";
import { parseSuggestIntervalMs, refreshSuggestions } from "./suggest.js";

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
  // Still runs (so `docker compose up` works from a clean clone), but does nothing on Base.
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
  const walletClient = makeWalletClient(config.agentKey);
  const signer = walletClient.account?.address.toLowerCase();
  if (signer !== config.agentId) log(`warning: AGENT_KEY signs as ${signer}, but AGENT_ADDRESS is ${config.agentId}; vault calls will be refused`);
  const deps = { db: db.db, walletClient, config, log };
  log(`worker started: agent ${config.agentId}, every ${intervalMs}ms`);
  loop = startLoop(
    () => recordTick(db.db, () => tick(deps), { log }),
    intervalMs,
    (err) => log(`tick failed: ${err instanceof Error ? err.message : String(err)}`),
  );
}

// Suggestions need only the database and an RPC endpoint, so they run with or without an agent key.
const suggestMs = parseSuggestIntervalMs(process.env.SUGGEST_INTERVAL_MS);
let suggestLoop: Loop | null = null;
if (suggestMs > 0) {
  const suggestDeps = {
    db: db.db,
    listed: readListedTokens(),
    // A token with no ETH pool has no prices: nothing to suggest, and not a failure worth a log line every run.
    // The prices this worker recorded each tick; the pool's Sync logs only when it has recorded none for the token.
    readPrices: async (tokenId: string, range: { from: Date; to: Date }) => {
      const recorded = await readRecordedPrices(db.db, tokenId, range);
      if (recorded.length > 0) return recorded.map((p) => ({ at: p.t, price: p.price }));
      return readPoolPrices(tokenId, range).catch((err) => {
        if (err instanceof NoPoolError) return [];
        throw err;
      });
    },
    log,
  };
  const runSuggest = () => refreshSuggestions(suggestDeps).then(() => undefined);
  log(`suggestions: checking every ${Math.round(suggestMs / 60_000)} min`);
  suggestLoop = startLoop(runSuggest, suggestMs, (err) => log(`suggestions failed: ${err instanceof Error ? err.message : String(err)}`));
  // A first look soon after start, not one interval later.
  setTimeout(() => void runSuggest().catch((err) => log(`suggestions failed: ${err instanceof Error ? err.message : String(err)}`)), 15_000).unref();
}

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`worker stopping (${signal})`);
  await Promise.all([loop.stop(), suggestLoop?.stop()]);
  await db.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
