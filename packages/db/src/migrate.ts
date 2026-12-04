import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./client.js";
import { loadRootEnv, requireDatabaseUrl } from "./env.js";

// Works from both src/ (tsx) and dist/ (node): the drizzle folder is one level up.
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

loadRootEnv();
const handle = createDb(requireDatabaseUrl());
try {
  await migrate(handle.db, { migrationsFolder });
  console.log("migrations applied");
} finally {
  await handle.close();
}
