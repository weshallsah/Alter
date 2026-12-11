// Read-only smoke test against Base Sepolia. Sends no transaction and never reads a private key.
//   pnpm --filter @alter/scripts exec tsx base-smoke.ts
import { readFileSync } from "node:fs";
import { createPublicClient, formatEther, formatGwei, http, parseAbi, zeroAddress } from "viem";
import { baseSepolia } from "viem/chains";

// Router, WETH and RPC come from the environment (.env), never from code. Wallet addresses come from .env.base (ADDRESS lines only).
for (const file of ["../.env", "../.env.base"]) {
  try {
    for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (!m || /KEY/.test(m[1]!)) continue;
      process.env[m[1]!] ??= m[2]!;
    }
  } catch {
    // file missing
  }
}

const need = (n: string) => process.env[n] || (console.error(`${n} is not set`), process.exit(1));
const rpc = process.env.BASE_RPC_URL || "https://sepolia.base.org";
const client = createPublicClient({ chain: baseSepolia, transport: http(rpc) });

const routerAbi = parseAbi(["function WETH() view returns (address)", "function factory() view returns (address)"]);
const factoryAbi = parseAbi(["function getPair(address,address) view returns (address)", "function allPairsLength() view returns (uint256)"]);

const router = need("V2_ROUTER") as `0x${string}`;
const weth = need("WETH") as `0x${string}`;
let failed = 0;
const row = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(28)} ${detail}`);
};

const chainId = await client.getChainId();
row("chain id", chainId === 84532, `${chainId} (want 84532) via ${rpc}`);
const block = await client.getBlockNumber();
row("block number", block > 0n, String(block));
const routerWeth = await client.readContract({ address: router, abi: routerAbi, functionName: "WETH" });
row("router.WETH()", routerWeth.toLowerCase() === weth.toLowerCase(), `${routerWeth} (env WETH ${weth})`);
const factory = await client.readContract({ address: router, abi: routerAbi, functionName: "factory" });
row("router.factory()", factory !== zeroAddress, factory);
const pairs = await client.readContract({ address: factory, abi: factoryAbi, functionName: "allPairsLength" });
row("factory.allPairsLength()", pairs > 0n, String(pairs));
// getPair(WETH, WETH) is not a real pair: the call must work and answer the zero address, proving the read path.
const pair = await client.readContract({ address: factory, abi: factoryAbi, functionName: "getPair", args: [weth, weth] });
row("factory.getPair(WETH,WETH)", pair === zeroAddress, `${pair} (no such pair, call works)`);
const gasPrice = await client.getGasPrice();
row("gas price", gasPrice > 0n, `${formatGwei(gasPrice)} gwei`);

for (const role of ["OWNER", "AGENT", "MARKET_MOVER", "DEPLOYER"]) {
  const address = process.env[`${role}_ADDRESS`] as `0x${string}` | undefined;
  if (!address) {
    row(`${role} balance`, false, `${role}_ADDRESS missing in .env.base`);
    continue;
  }
  const wei = await client.getBalance({ address });
  console.log(`INFO  ${role.padEnd(12)} balance ${formatEther(wei)} ETH  ${address}`);
}
console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
