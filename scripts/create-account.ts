// Create a new Hedera TESTNET account, paid for by the owner account, and save
// its ID and private key into the repo-root .env under a name prefix.
//
//   pnpm --filter @alter/scripts create-account MARKET_MOVER
//   pnpm --filter @alter/scripts create-account AGENT 20     (20 HBAR starting balance)
//
// The private key is written to .env only. It is never printed.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AccountCreateTransaction, Client, Hbar, PrivateKey } from "@hashgraph/sdk";

const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));
const DEFAULT_START_HBAR = 10;

function fail(message: string): never {
  console.error(`create-account: ${message}`);
  process.exit(1);
}

/** Parse the owner's key: DER-encoded (starts with 30) or raw ECDSA hex, with or without 0x. */
function parseOwnerKey(text: string): PrivateKey {
  const hex = text.trim().replace(/^0x/, "");
  return hex.startsWith("30") ? PrivateKey.fromStringDer(hex) : PrivateKey.fromStringECDSA(hex);
}

/** Value of NAME in the .env text, or undefined when the line is missing. */
function readEnvValue(env: string, name: string): string | undefined {
  return env.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1]?.trim();
}

/** Set NAME=value in the .env text, replacing the line if it exists. */
function setEnvValue(env: string, name: string, value: string): string {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  if (pattern.test(env)) return env.replace(pattern, line);
  return `${env.replace(/\s*$/, "")}\n${line}\n`;
}

const [prefixArg, hbarArg] = process.argv.slice(2);
if (!prefixArg || !/^[A-Z][A-Z0-9_]*$/.test(prefixArg)) {
  fail("usage: create-account <PREFIX> [startHbar]   e.g. create-account MARKET_MOVER 10");
}
const prefix = prefixArg;
const startHbar = hbarArg === undefined ? DEFAULT_START_HBAR : Number(hbarArg);
if (!Number.isFinite(startHbar) || startHbar < 0) fail(`bad starting balance "${hbarArg}"`);

let envText: string;
try {
  envText = readFileSync(ENV_PATH, "utf8");
} catch {
  fail("no .env at the repo root. Copy .env.example to .env and fill in the owner account first.");
}

if ((readEnvValue(envText, "HEDERA_NETWORK") ?? "testnet") !== "testnet") {
  fail("HEDERA_NETWORK is not testnet. This script only runs on testnet.");
}

const ownerId = readEnvValue(envText, "OWNER_ACCOUNT_ID");
const ownerKeyText = readEnvValue(envText, "OWNER_KEY");
if (!ownerId || !ownerKeyText) {
  fail("OWNER_ACCOUNT_ID and OWNER_KEY must be set in .env. The owner account pays for the new one.");
}

const idName = `${prefix}_ACCOUNT_ID`;
const keyName = `${prefix}_KEY`;
if (readEnvValue(envText, idName) || readEnvValue(envText, keyName)) {
  fail(`${idName} or ${keyName} already has a value in .env. Clear both lines first if you want a new account.`);
}

const client = Client.forTestnet();
try {
  client.setOperator(ownerId, parseOwnerKey(ownerKeyText));

  // ECDSA with an EVM alias, so the account also works through the JSON-RPC relay.
  const newKey = PrivateKey.generateECDSA();
  const response = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(newKey)
    .setInitialBalance(new Hbar(startHbar))
    .execute(client);
  const receipt = await response.getReceipt(client);
  const accountId = receipt.accountId;
  if (!accountId) fail("the network returned no account ID");

  // Re-read .env in case it changed while the transaction was in flight.
  let updated = readFileSync(ENV_PATH, "utf8");
  updated = setEnvValue(updated, idName, accountId.toString());
  updated = setEnvValue(updated, keyName, `0x${newKey.toStringRaw()}`);
  writeFileSync(ENV_PATH, updated);

  console.log(`created ${accountId.toString()} with ${startHbar} HBAR`);
  console.log(`saved ${idName} and ${keyName} to .env (key not shown)`);
  console.log(`https://hashscan.io/testnet/account/${accountId.toString()}`);
} finally {
  client.close();
}
