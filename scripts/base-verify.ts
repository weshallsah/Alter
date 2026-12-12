// Verifies the deployed AlterVault source on Basescan (Base Sepolia) so the code is readable there.
//   BASESCAN_API_KEY=... tsx base-verify.ts <vaultAddress>   the vault is deployed by its owner (browser or smoke test), so pass its address
// Uses the Etherscan v2 API (chainid 84532) with the Solidity standard-json input of the build that produced the bytecode.
// A free key is made at https://basescan.org/myapikey. Sends no transaction.
import { readdirSync, readFileSync } from "node:fs";
import { createPublicClient, encodeAbiParameters, http, parseAbi, parseEther, type Address } from "viem";
import { baseSepolia } from "viem/chains";

const key = process.env.BASESCAN_API_KEY;
if (!key) {
  console.error("BASESCAN_API_KEY is not set (create one at https://basescan.org/myapikey)");
  process.exit(1);
}
const vault = process.argv[2] as Address | undefined;
if (!vault || !/^0x[0-9a-fA-F]{40}$/.test(vault)) throw new Error("usage: base-verify.ts <vaultAddress>");

const need = (n: string) => process.env[n] || (console.error(`${n} is not set`), process.exit(1));
for (const file of ["../.env.base", "../.env"]) {
  try {
    for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (m && !/KEY/.test(m[1]!)) process.env[m[1]!] ??= m[2]!;
    }
  } catch {
    // missing
  }
}

// The build that produced the deployed bytecode: the one whose sources include contracts/AlterVault.sol.
const dir = new URL("../contracts/artifacts/build-info/", import.meta.url);
const SOURCE = "project/contracts/AlterVault.sol";
let input: { language: string; settings: unknown; sources: Record<string, unknown> } | undefined;
let compiler = "";
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") && !x.endsWith(".output.json"))) {
  const j = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  if (j.input?.sources?.[SOURCE]) {
    input = { ...j.input, sources: { [SOURCE]: j.input.sources[SOURCE] } };
    compiler = j.solcLongVersion;
    break;
  }
}
if (!input) throw new Error("no build-info with AlterVault.sol; run: sh contracts/docker.sh compile");

// The owner is whoever deployed the vault from their wallet: read it from the contract, there is no static owner address.
const client = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_RPC_URL || "https://sepolia.base.org") });
if ((await client.getChainId()) !== 84532) throw new Error("not Base Sepolia (84532). Refusing.");
const owner = await client.readContract({ address: vault, abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" });

const args = encodeAbiParameters(
  [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
  [owner, need("AGENT_ADDRESS") as Address, need("V2_ROUTER") as Address, need("WETH") as Address, parseEther("0.0002"), parseEther("0.002")],
).slice(2);

const api = "https://api.etherscan.io/v2/api?chainid=84532";
const body = new URLSearchParams({
  apikey: key,
  module: "contract",
  action: "verifysourcecode",
  contractaddress: vault,
  sourceCode: JSON.stringify(input),
  codeformat: "solidity-standard-json-input",
  contractname: `${SOURCE}:AlterVault`,
  compilerversion: `v${compiler}`,
  constructorArguements: args,
});
const res = (await (await fetch(api, { method: "POST", body })).json()) as { status: string; message: string; result: string };
console.log("submit:", res.message, res.result);
if (res.status !== "1") process.exit(1);
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const q = (await (await fetch(`${api}&module=contract&action=checkverifystatus&guid=${res.result}&apikey=${key}`)).json()) as { result: string };
  console.log("status:", q.result);
  if (/pass|already verified/i.test(q.result)) {
    console.log(`verified: https://sepolia.basescan.org/address/${vault}#code`);
    process.exit(0);
  }
  if (/fail/i.test(q.result)) process.exit(1);
}
console.error("still pending; check the address page later");
process.exit(1);
