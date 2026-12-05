import { createDb } from "./client.js";
import { runMigrations, seedLegacyVault } from "./migrations.js";
import { loadRootEnv } from "./node-env.js";

loadRootEnv();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("migrate: DATABASE_URL is not set. Copy .env.example to .env, or set it on the service.");
  process.exit(1);
}
const { OWNER_ACCOUNT_ID: legacyOwner, SMART_WALLET_ADDRESS: legacyVault } = process.env;
try {
  await runMigrations(url, { legacyOwnerAccountId: legacyOwner });
} catch (err) {
  console.error(`migrate failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
console.log("migrations applied");

if (legacyOwner && legacyVault) {
  const handle = createDb(url);
  try {
    const mirrorUrl = process.env.HEDERA_MIRROR_NODE_URL || "https://testnet.mirrornode.hedera.com";
    const added = await seedLegacyVault(handle.db, { ownerAccountId: legacyOwner, vault: legacyVault, mirrorUrl });
    console.log(added ? `vault row added for ${legacyOwner}` : `vault row for ${legacyOwner} already present`);
  } catch (err) {
    console.warn(`legacy vault row skipped: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await handle.close();
  }
}
