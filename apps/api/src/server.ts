import { randomBytes } from "node:crypto";
import { getHistory } from "@alter/chain";
import { exitIfMissingInProduction, loadRootEnv } from "@alter/chain/node-env";
import { createDb, requireDatabaseUrl } from "@alter/db";
import { buildApp } from "./app.js";
import { vaultScanOptions } from "./chain.js";
import { withRecordedPrices } from "./history.js";
import { ExtractionSchema, compilePrompt } from "./compile.js";
import { chatModelFromEnv } from "./llm/chat.js";
import { completeJson } from "./llm/index.js";
import { WordingSchema, wordingPrompt } from "./wording.js";

loadRootEnv();
// Production never falls back to a random secret, localhost:3000 or the loopback host.
exitIfMissingInProduction(
  "api",
  ["SESSION_SECRET", "APP_ORIGIN", "DATABASE_URL", "API_HOST"],
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length < 32 ? ["SESSION_SECRET (needs 32+ characters)"] : [],
);

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? "localhost";
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
  sessionSecret = randomBytes(32).toString("hex");
  console.warn("SESSION_SECRET is not set (32+ characters): using a random one, so sign-ins end when the api restarts.");
}

const db = createDb(requireDatabaseUrl());
const scan = vaultScanOptions(db.db);
const app = buildApp({
  checkDb: db.ping,
  db: db.db,
  sessionSecret,
  history: async (vault) => withRecordedPrices(db.db, await getHistory(vault, await scan(vault))),
  word: process.env.LLM_API_KEY
    ? async (habit, symbol, sentence) => (await completeJson(WordingSchema, wordingPrompt(habit, symbol, sentence))).sentence
    : undefined,
  extract: process.env.LLM_API_KEY ? (text) => completeJson(ExtractionSchema, compilePrompt(text)) : undefined,
  chat: chatModelFromEnv(),
  logger: true,
});

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await db.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  await db.close();
  process.exit(1);
}
