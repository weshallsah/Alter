// Deploy AlterVault to Hedera TESTNET as the owner, allow one token (which
// also associates the wallet with it), deposit HBAR, and save the address to .env.
//
//   sh contracts/docker.sh compile     (compile first; see README)
//   pnpm --filter @alter/scripts deploy-wallet [perTradeHbar] [dailyCapHbar] [depositHbar]
//
// Defaults: per-trade limit 2 HBAR, daily cap 10 HBAR, deposit 30 HBAR.
import { readFileSync } from "node:fs";
import {
  getAccount,
  hashscanContract,
  hashscanTx,
  idToAddress,
  makeClient,
  requireEnv,
  sendWalletTx,
  type Address,
} from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";
import { deployWallet } from "@alter/chain";
import { fail, saveEnvValue } from "./env-file.js";

loadRootEnv();
const [perTradeArg = "2", dailyArg = "10", depositArg = "30"] = process.argv.slice(2);
const toTinybar = (hbar: string) => {
  const n = Number(hbar);
  if (!Number.isFinite(n) || n < 0) fail("deploy-wallet", `bad HBAR amount "${hbar}"`);
  return BigInt(Math.round(n * 1e8));
};

const ARTIFACT = new URL("../contracts/artifacts/contracts/AlterVault.sol/AlterVault.json", import.meta.url);
let bytecode: `0x${string}`;
try {
  bytecode = JSON.parse(readFileSync(ARTIFACT, "utf8")).bytecode;
} catch {
  fail("deploy-wallet", "no compiled artifact. Run: sh contracts/docker.sh compile");
}

const client = makeClient(requireEnv("OWNER_ACCOUNT_ID"), requireEnv("OWNER_KEY"));
try {
  const owner = (await getAccount(requireEnv("OWNER_ACCOUNT_ID"))).evm_address;
  const agent = (await getAccount(requireEnv("AGENT_ACCOUNT_ID"))).evm_address;
  const tokenId = requireEnv("SAUCE_TOKEN_ID");

  const { contractId, address } = await deployWallet(requireEnv("OWNER_KEY"), {
    bytecode,
    owner,
    agent,
    router: requireEnv("SAUCERSWAP_ROUTER") as Address,
    whbar: idToAddress(requireEnv("WHBAR_TOKEN_ID")),
    perTradeLimit: toTinybar(perTradeArg),
    dailyCap: toTinybar(dailyArg),
  });
  saveEnvValue("SMART_WALLET_ADDRESS", address);
  saveEnvValue("SMART_WALLET_ID", contractId);
  console.log(`deployed AlterVault ${contractId} (${address})`);
  console.log(`  ${hashscanContract(contractId)}`);

  const allow = await sendWalletTx(client, address, "setTokenAllowed", [idToAddress(tokenId), true], { gas: 1_000_000 });
  console.log(`allow + associate ${tokenId}: ${allow.status} ${allow.revert ?? ""}\n  ${hashscanTx(allow.txId)}`);
  if (!allow.ok) process.exitCode = 1;

  const deposit = toTinybar(depositArg);
  if (deposit > 0n) {
    const dep = await sendWalletTx(client, address, "deposit", [], { gas: 100_000, payableTinybar: deposit });
    console.log(`deposit ${depositArg} HBAR: ${dep.status} ${dep.revert ?? ""}\n  ${hashscanTx(dep.txId)}`);
    if (!dep.ok) process.exitCode = 1;
  }
} finally {
  client.close();
}
