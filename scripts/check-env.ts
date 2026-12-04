// Check the repo-root .env against Hedera TESTNET. Read-only: sends no transactions.
//
//   pnpm --filter @alter/scripts check-env
//
// Prints which variables are set, each account's balance, and whether each
// private key matches its account. Private keys and API keys are never printed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrivateKey } from "@hashgraph/sdk";

const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));

const SECRET_NAMES = new Set(["OWNER_KEY", "AGENT_KEY", "MARKET_MOVER_KEY", "LLM_API_KEY", "POSTGRES_PASSWORD", "DATABASE_URL"]);
const EXPECTED = [
  "HEDERA_NETWORK", "HEDERA_RPC_URL", "HEDERA_CHAIN_ID", "HEDERA_MIRROR_NODE_URL",
  "OWNER_ACCOUNT_ID", "OWNER_KEY", "AGENT_ACCOUNT_ID", "AGENT_KEY",
  "MARKET_MOVER_ACCOUNT_ID", "MARKET_MOVER_KEY",
  "SAUCERSWAP_ROUTER", "SAUCERSWAP_ROUTER_ID", "WHBAR_TOKEN_ID", "SAUCE_TOKEN_ID",
  "SMART_WALLET_ADDRESS", "HCS_TOPIC_ID",
  "DATABASE_URL", "LLM_PROVIDER", "LLM_MODEL", "LLM_API_KEY",
];
/** Names from earlier versions of .env.example and what replaced them. */
const RENAMED: Record<string, string> = {
  VAULT_ADDRESS: "SMART_WALLET_ADDRESS",
  HEDERA_JSON_RPC_URL: "HEDERA_RPC_URL",
  OWNER_PRIVATE_KEY: "OWNER_KEY",
  AGENT_PRIVATE_KEY: "AGENT_KEY",
  MARKET_MOVER_PRIVATE_KEY: "MARKET_MOVER_KEY",
};

function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m?.[1]) out.set(m[1], (m[2] ?? "").trim().replace(/^["']|["']$/g, ""));
  }
  return out;
}

function parseKey(text: string): PrivateKey {
  const hex = text.replace(/^0x/, "");
  return hex.startsWith("30") ? PrivateKey.fromStringDer(hex) : PrivateKey.fromStringECDSA(hex);
}

let env: Map<string, string>;
try {
  env = parseEnv(readFileSync(ENV_PATH, "utf8"));
} catch {
  console.error("check-env: no .env at the repo root");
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
for (const [old, replacement] of Object.entries(RENAMED)) {
  if (env.has(old)) problem(`${old} is an old name. Rename the line to ${replacement}.`);
}

const network = env.get("HEDERA_NETWORK");
if (network !== "testnet") problem(`HEDERA_NETWORK is "${network ?? ""}", expected "testnet"`);
const mirror = env.get("HEDERA_MIRROR_NODE_URL") || "https://testnet.mirrornode.hedera.com";
if (!mirror.includes("testnet")) {
  console.error("check-env: the mirror node URL is not a testnet URL; stopping.");
  process.exit(1);
}

console.log("\nAccounts (from the testnet mirror node)");
for (const prefix of ["OWNER", "AGENT", "MARKET_MOVER"]) {
  const id = env.get(`${prefix}_ACCOUNT_ID`);
  const keyText = env.get(`${prefix}_KEY`);
  if (!id) {
    console.log(`  ${prefix.padEnd(13)} not set`);
    continue;
  }
  if (!/^\d+\.\d+\.\d+$/.test(id)) {
    problem(`${prefix}_ACCOUNT_ID is not in 0.0.x format`);
    continue;
  }
  let account: { balance?: { balance?: number }; key?: { _type?: string; key?: string } | null; evm_address?: string };
  try {
    const res = await fetch(`${mirror}/api/v1/accounts/${id}`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) {
      problem(`${prefix}: account ${id} does not exist on testnet`);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    account = (await res.json()) as typeof account;
  } catch (err) {
    problem(`${prefix}: mirror node lookup failed (${err instanceof Error ? err.message : "unknown error"})`);
    continue;
  }

  const hbar = (account.balance?.balance ?? 0) / 1e8;
  const keyType = account.key?._type ?? "unknown";
  console.log(`  ${prefix.padEnd(13)} ${id}  ${hbar.toFixed(4)} HBAR  key type ${keyType}  evm ${account.evm_address ?? "?"}`);

  if (keyType !== "ECDSA_SECP256K1") {
    problem(`${prefix}: key type is ${keyType}. The JSON-RPC relay and Hardhat need an ECDSA account.`);
  }
  if (!keyText) {
    problem(`${prefix}_KEY is empty`);
  } else {
    try {
      const derived = parseKey(keyText).publicKey.toStringRaw().toLowerCase();
      if (derived !== (account.key?.key ?? "").toLowerCase()) {
        problem(`${prefix}_KEY does not match the key on account ${id}`);
      } else {
        console.log(`  ${"".padEnd(13)} private key matches the account`);
      }
    } catch {
      problem(`${prefix}_KEY could not be parsed as a private key`);
    }
  }
  if (hbar < 1) problem(`${prefix}: balance is below 1 HBAR`);
}

console.log(problems === 0 ? "\nNo problems found." : `\n${problems} problem(s) found.`);
process.exit(problems === 0 ? 0 : 1);
