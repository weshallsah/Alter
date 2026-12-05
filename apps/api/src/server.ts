import { getHistory, loadRootEnv as loadChainEnv, networkConfigError } from "@alter/chain";
import { createDb, loadRootEnv, requireDatabaseUrl } from "@alter/db";
import { buildApp } from "./app.js";
import { ExtractionSchema, compilePrompt } from "./compile.js";
import { ChatReplySchema } from "./chat.js";
import { completeJson } from "./llm/index.js";
import { WordingSchema, wordingPrompt } from "./wording.js";
import { createOwnerOps } from "./owner.js";

loadRootEnv();
loadChainEnv();

// Refuse to start when HEDERA_NETWORK and the mirror node URL name different networks.
const networkError = networkConfigError();
if (networkError) {
  console.error(`api: refusing to start. ${networkError}`);
  process.exit(1);
}

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? "127.0.0.1";

const db = createDb(requireDatabaseUrl());
const app = buildApp({
  checkDb: db.ping,
  db: db.db,
  owner: createOwnerOps(),
  history: (accountId, network) => getHistory(accountId, network),
  word: process.env.LLM_API_KEY
    ? async (habit, symbol, sentence) => (await completeJson(WordingSchema, wordingPrompt(habit, symbol, sentence))).sentence
    : undefined,
  extract: process.env.LLM_API_KEY ? (text) => completeJson(ExtractionSchema, compilePrompt(text)) : undefined,
  ask: process.env.LLM_API_KEY ? (prompt) => completeJson(ChatReplySchema, prompt) : undefined,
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
