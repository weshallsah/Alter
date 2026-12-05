// Fails when a web build copied any .env file into its server assets (a traced `new URL("../.env", import.meta.url)`).
import { existsSync, readdirSync } from "node:fs";

const dir = new URL("../apps/web/.next/server/assets/", import.meta.url);
const leaked = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(".env")) : [];
if (leaked.length) {
  console.error(`web bundle carries env files: ${leaked.join(", ")} in apps/web/.next/server/assets`);
  process.exit(1);
}
console.log("web bundle: no .env files in server assets");
