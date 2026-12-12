import { runMigrations } from "./migrations.js";
import { loadRootEnv } from "./node-env.js";

loadRootEnv();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("migrate: DATABASE_URL is not set. Copy .env.example to .env, or set it on the service.");
  process.exit(1);
}
// Needed only to migrate a database that still holds rows from before per-user vaults (migration 0003).
const { OWNER_ACCOUNT_ID: legacyOwner } = process.env;
try {
  await runMigrations(url, { legacyOwnerAccountId: legacyOwner });
} catch (err) {
  console.error(`migrate failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
console.log("migrations applied");
