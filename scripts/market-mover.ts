// Move the price of a test-token WETH pool on Base Sepolia by about a given percent, with one swap on the Uniswap V2 router
// from the MARKET_MOVER account. Base Sepolia (84532) only.
//
//   tsx market-mover.ts 1              token price up ~1% (buys the token with ETH)        default token: first in docs/base/deployed.json
//   tsx market-mover.ts -1             token price down ~1% (sells the token for ETH; the mover must hold some, buy first)
//   tsx market-mover.ts 2 tNVDA        a token by symbol from docs/base/deployed.json, or by 0x address
//   tsx market-mover.ts 1 --dry-run    print what would be sent, send nothing
//
// This is the disclosed second account that induces the price move in the demo. It is not part of the agent.
import { readFileSync } from "node:fs";
import { createWalletClient, formatEther, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { BASE_SEPOLIA_CHAIN_ID as BASE_SEPOLIA_ID, builderDataSuffix, erc20Abi, ethInForPriceRise, getPool, minOutForSlippage, publicClient, quoteEthToToken, quoteTokenToEth, requireEnv, routerAbi, tokenInForPriceDrop } from "@alter/chain";
import { loadEnvFiles } from "./load-env.js";

loadEnvFiles();
const fail = (msg: string): never => {
  console.error(`market-mover: ${msg}`);
  process.exit(1);
};

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const dryRun = process.argv.includes("--dry-run");
const percent = Number(args[0]);
if (!Number.isFinite(percent) || percent === 0 || Math.abs(percent) > 20) fail("usage: market-mover <percent> [symbol|0xaddress] [--dry-run]   percent between -20 and 20, not 0");

function resolveToken(arg: string | undefined): Address {
  if (arg && /^0x[0-9a-fA-F]{40}$/.test(arg)) return arg as Address;
  let tokens: { symbol: string; address: Address }[];
  try {
    tokens = (JSON.parse(readFileSync(new URL("../docs/base/deployed.json", import.meta.url), "utf8")) as { tokens: typeof tokens }).tokens;
  } catch {
    return fail("docs/base/deployed.json not found: deploy the test tokens first, or pass a 0x token address");
  }
  const hit = arg ? tokens.find((t) => t.symbol.toLowerCase() === arg.toLowerCase()) : tokens[0];
  return hit?.address ?? fail(`unknown token "${arg}"`);
}

const client = publicClient();
const chainId = await client.getChainId();
if (chainId !== BASE_SEPOLIA_ID) fail(`chain id is ${chainId}, not ${BASE_SEPOLIA_ID} (Base Sepolia). Refusing.`);
const router = requireEnv("V2_ROUTER") as Address;
const weth = requireEnv("WETH") as Address;
const routerWeth = (await client.readContract({ address: router, abi: parseAbi(["function WETH() view returns (address)"]), functionName: "WETH" })) as string;
if (routerWeth.toLowerCase() !== weth.toLowerCase()) fail(`router.WETH() is ${routerWeth}, not the WETH env. Refusing.`);

const tokenAddress = resolveToken(args[1]);
const before = await getPool(tokenAddress, client);
const { token } = before;
console.log(`pool before: 1 ${token.symbol} = ${before.priceEth.toFixed(8)} ETH`);

const account = privateKeyToAccount(requireEnv("MARKET_MOVER_KEY") as Hex);
const wallet = createWalletClient({ account, chain: baseSepolia, transport: http(process.env.BASE_RPC_URL), dataSuffix: builderDataSuffix(process.env.BUILDER_CODE) }); // ERC-8021 attribution when BUILDER_CODE is set
const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
const wait = async (hash: Hex, label: string) => {
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") fail(`${label} reverted: ${hash}`);
  console.log(`  ok ${label}  ${hash}`);
};

if (percent > 0) {
  const ethIn = ethInForPriceRise(before.reserveEth, percent);
  const quote = await quoteEthToToken(ethIn, tokenAddress, client);
  console.log(`buy ${token.symbol} with ${formatEther(ethIn)} ETH (quote ${quote} units)`);
  if (dryRun) process.exit(0);
  const hash = await wallet.writeContract({ address: router, abi: routerAbi, functionName: "swapExactETHForTokens", args: [minOutForSlippage(quote, 100), [weth, tokenAddress], account.address, deadline], value: ethIn });
  await wait(hash, "swap ETH -> token");
} else {
  const tokenIn = tokenInForPriceDrop(before.reserveToken, -percent);
  const quote = await quoteTokenToEth(tokenIn, tokenAddress, client);
  console.log(`sell ${tokenIn} ${token.symbol} units for about ${formatEther(quote)} ETH`);
  if (dryRun) process.exit(0);
  const balance = (await client.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [account.address] })) as bigint;
  if (balance < tokenIn) fail(`the mover holds ${balance} units but needs ${tokenIn}. Buy ${token.symbol} first (positive percent).`);
  await wait(await wallet.writeContract({ address: tokenAddress, abi: erc20Abi, functionName: "approve", args: [router, tokenIn] }), "approve router");
  await wait(await wallet.writeContract({ address: router, abi: routerAbi, functionName: "swapExactTokensForETH", args: [tokenIn, minOutForSlippage(quote, 100), [tokenAddress, weth], account.address, deadline] }), "swap token -> ETH");
}
const after = await getPool(tokenAddress, client);
console.log(`pool after: 1 ${token.symbol} = ${after.priceEth.toFixed(8)} ETH (${(((after.priceEth / before.priceEth) - 1) * 100).toFixed(2)}%)`);
