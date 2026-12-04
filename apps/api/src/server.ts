import { createDb, loadRootEnv, requireDatabaseUrl } from "@alter/db";
import { buildApp } from "./app.js";

loadRootEnv();

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? "127.0.0.1";

const db = createDb(requireDatabaseUrl());
const app = buildApp({ checkDb: db.ping, logger: true });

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
