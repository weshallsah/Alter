// Check the repo-root .env and .env.base against Base Sepolia (84532). Read-only: sends no transactions.
//
//   pnpm --filter @alter/scripts check-env
//
// Prints which variables are set (names only for secrets), each wallet's balance, and whether each private key matches its address.
// Static keys are only AGENT, DEPLOYER and MARKET_MOVER. There is no owner key: owners sign in their own browser wallet.
// Private keys and API keys are never printed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, formatEther, http, type Address, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const ENV_PATHS = ["../.env.base", "../.env"].map((p) => fileURLToPath(new URL(p, import.meta.url)));

const SECRET_NAMES = new Set(["AGENT_KEY", "DEPLOYER_KEY", "MARKET_MOVER_KEY", "LLM_API_KEY", "POSTGRES_PASSWORD", "DATABASE_URL", "SESSION_SECRET", "PROXY_SECRET"]);
const EXPECTED = [
  "BASE_RPC_URL", "V2_ROUTER", "WETH",
  "AGENT_ADDRESS", "AGENT_KEY", "DEPLOYER_ADDRESS", "DEPLOYER_KEY", "MARKET_MOVER_ADDRESS", "MARKET_MOVER_KEY",
  "DATABASE_URL", "LLM_PROVIDER", "LLM_MODEL", "LLM_API_KEY",
];
/** Names that must not exist any more (static owner key and other retired variables). */
const FORBIDDEN = ["OWNER_KEY", "OWNER_ADDRESS", "OWNER_ACCOUNT_ID", "OWNER_PRIVATE_KEY"];

function parseEnv(text: string, into: Map<string, string>): void {
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m?.[1] && !into.has(m[1])) into.set(m[1], (m[2] ?? "").trim().replace(/^["']|["']$/g, ""));
  }
}

const env = new Map<string, string>();
let found = false;
for (const path of ENV_PATHS) {
  try {
    parseEnv(readFileSync(path, "utf8"), env);
    found = true;
  } catch {
    // missing file
  }
}
if (!found) {
  console.error("check-env: no .env or .env.base at the repo root");
  process.exit(1);
}

let problems = 0;
const problem = (msg: string) => {
  problems++;
  console.log(`  PROBLEM  ${msg}`);
};

console.log("Variables");
for (const name of EXPECTED) {
  const value = env.get(name);
  const shown = !value ? "(empty)" : SECRET_NAMES.has(name) ? "set (hidden)" : value;
  console.log(`  ${name.padEnd(26)} ${shown}`);
}
for (const name of FORBIDDEN) if (env.has(name)) problem(`${name} must not exist: owners sign in their own wallet, there is no static owner key. Remove the line.`);

const rpc = env.get("BASE_RPC_URL") || "https://sepolia.base.org";
const client = createPublicClient({ chain: baseSepolia, transport: http(rpc) });
try {
  const id = await client.getChainId();
  if (id !== 84532) {
    console.error(`check-env: ${rpc} is chain ${id}, not 84532 (Base Sepolia); stopping.`);
    process.exit(1);
  }
  console.log(`\nchain id 84532 ok via ${rpc}`);
} catch (err) {
  problem(`RPC lookup failed (${err instanceof Error ? err.message : "unknown error"})`);
}

console.log("\nWallets (balances from the RPC)");
for (const prefix of ["AGENT", "DEPLOYER", "MARKET_MOVER"]) {
  const address = env.get(`${prefix}_ADDRESS`) as Address | undefined;
  const keyText = env.get(`${prefix}_KEY`);
  if (!address) {
    console.log(`  ${prefix.padEnd(13)} not set`);
    continue;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    problem(`${prefix}_ADDRESS is not a 0x address`);
    continue;
  }
  try {
    console.log(`  ${prefix.padEnd(13)} ${address}  ${formatEther(await client.getBalance({ address }))} ETH`);
  } catch (err) {
    problem(`${prefix}: balance lookup failed (${err instanceof Error ? err.message : "unknown error"})`);
  }
  if (!keyText) {
    problem(`${prefix}_KEY is empty`);
    continue;
  }
  try {
    const derived = privateKeyToAddress((keyText.startsWith("0x") ? keyText : `0x${keyText}`) as Hex);
    if (derived.toLowerCase() === address.toLowerCase()) console.log(`  ${"".padEnd(13)} private key matches the address`);
    else problem(`${prefix}_KEY does not match ${prefix}_ADDRESS`);
  } catch {
    problem(`${prefix}_KEY could not be parsed as a private key`);
  }
}

console.log(problems === 0 ? "\nNo problems found." : `\n${problems} problem(s) found.`);
process.exit(problems === 0 ? 0 : 1);
