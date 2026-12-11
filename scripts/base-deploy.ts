// Base Sepolia demo deploy: three labelled test stocks, three WETH pools, the vault, allowlist, deposit.
//
//   tsx base-deploy.ts            prints the plan (every transaction, ETH moved, gas estimate) and a plan hash. Sends nothing.
//   tsx base-deploy.ts --execute  sends the transactions, but only with ALTER_PLAN_HASH=<hash the plan printed>.
//
// Keys are read from .env.base (never printed). Router, WETH, RPC and the mainnet ETH/USD feed come from the environment.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  encodeDeployData,
  formatEther,
  http,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { VAULT_BYTECODE, walletAbi } from "@alter/chain";
import { TEST_STOCK_ABI, TEST_STOCK_BYTECODE } from "./test-stock-bytecode.js";

for (const file of ["../.env", "../.env.base"]) {
  try {
    for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (m) process.env[m[1]!] ??= m[2]!;
    }
  } catch {
    // file missing
  }
}

const env = (n: string, fallback?: string): string => {
  const v = process.env[n] || fallback;
  if (!v) {
    console.error(`${n} is not set`);
    process.exit(1);
  }
  return v;
};
const execute = process.argv.includes("--execute");

// ---- configuration ----
const STOCKS = ["AAPL", "NVDA", "TSLA"] as const;
const POOL_ETH = parseEther(process.env.POOL_ETH || "0.01");
const PER_TRADE_LIMIT = parseEther("0.0002");
const DAILY_CAP = parseEther("0.002");
const VAULT_DEPOSIT = parseEther(process.env.VAULT_DEPOSIT_ETH || "0.005");
const TOKEN_SUPPLY_FACTOR = 3n; // minted per token, in multiples of what the pool takes; the rest stays with the deployer
const STATE_FILE = new URL("./.base-deploy-state.json", import.meta.url);

const rpc = env("BASE_RPC_URL", "https://sepolia.base.org");
const router = env("V2_ROUTER") as Address;
const weth = env("WETH") as Address;
const stocksApi = process.env.TOKENIZED_STOCKS_API_URL || "https://api.coinbase.com/v1/tokenized-stocks";
const mainnetRpc = process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org";
const ethUsdFeed = env("CHAINLINK_ETH_USD_FEED") as Address;

const sepolia = createPublicClient({ chain: baseSepolia, transport: http(rpc) });
const mainnet = createPublicClient({ chain: base, transport: http(mainnetRpc) });

const routerAbi = parseAbi([
  "function WETH() view returns (address)",
  "function factory() view returns (address)",
  "function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256, uint256, uint256)",
]);
const erc20Abi = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const feedAbi = parseAbi([
  "function description() view returns (string)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)",
]);

interface Step {
  n: number;
  what: string;
  from: "deployer" | "owner";
  to: string;
  valueWei: bigint;
  gas: bigint;
  gasBasis: "estimated" | "typical";
}

// ---- stock data: symbols, decimals and multipliers from the API; reference prices from the mainnet Chainlink feeds ----
interface StockInfo {
  symbol: string;
  testSymbol: string;
  testName: string;
  decimals: number;
  multiplier: number;
  referenceUsd: number;
  feed: Address;
  priceEthPerToken: number;
}

async function readFeed(feed: Address) {
  const [dec, round] = await Promise.all([
    mainnet.readContract({ address: feed, abi: feedAbi, functionName: "decimals" }),
    mainnet.readContract({ address: feed, abi: feedAbi, functionName: "latestRoundData" }),
  ]);
  return { value: Number(round[1]) / 10 ** dec, updatedAt: Number(round[3]) };
}

async function loadStocks(): Promise<StockInfo[]> {
  const list: { contract_address: string; symbol: string; decimals: number; multiplier?: number }[] = [];
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL(stocksApi);
    url.searchParams.set("page_size", "500");
    if (token) url.searchParams.set("page_token", token);
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`stocks API HTTP ${res.status}`);
    const body = (await res.json()) as { tokens?: typeof list; next_page_token?: string };
    list.push(...(body.tokens ?? []));
    token = body.next_page_token;
    if (!token) break;
  }
  const navRes = await fetch(new URL("nav-feeds?page_size=500", stocksApi.endsWith("/") ? stocksApi : `${stocksApi}/`), { signal: AbortSignal.timeout(20_000) });
  const feeds = new Map(((await navRes.json()) as { nav_feeds: { contract_address: string; nav_feed_address: string }[] }).nav_feeds.map((f) => [f.contract_address.toLowerCase(), f.nav_feed_address as Address]));
  const eth = await readFeed(ethUsdFeed);
  const out: StockInfo[] = [];
  for (const symbol of STOCKS) {
    const t = list.find((x) => x.symbol.replace(/c$/, "") === symbol);
    if (!t) throw new Error(`${symbol} is not in the tokenized stocks API`);
    const feed = feeds.get(t.contract_address.toLowerCase());
    if (!feed) throw new Error(`no NAV feed for ${symbol}`);
    const ref = await readFeed(feed);
    out.push({
      symbol,
      testSymbol: `t${symbol}`,
      testName: `Test ${symbol} (testnet, not a real stock)`,
      decimals: t.decimals,
      multiplier: t.multiplier ?? 1,
      referenceUsd: ref.value,
      feed,
      priceEthPerToken: ref.value / eth.value,
    });
  }
  return out;
}

const tokensFor = (s: StockInfo) => {
  // tokens in the pool for POOL_ETH at the reference price, in the token's smallest unit
  const whole = Number(formatEther(POOL_ETH)) / s.priceEthPerToken;
  return BigInt(Math.round(whole * 10 ** s.decimals));
};

// ---- plan ----
async function buildPlan() {
  const owner = env("OWNER_ADDRESS") as Address;
  const agent = env("AGENT_ADDRESS") as Address;
  const deployer = env("DEPLOYER_ADDRESS") as Address;
  const stocks = await loadStocks();
  const gasPrice = await sepolia.getGasPrice();

  const vaultArgs = [owner, agent, router, weth, PER_TRADE_LIMIT, DAILY_CAP] as const;
  const vaultGas = await sepolia
    .estimateGas({ account: deployer, data: encodeDeployData({ abi: walletAbi, bytecode: VAULT_BYTECODE as Hex, args: vaultArgs }) })
    .then((g) => ({ gas: g, basis: "estimated" as const }))
    .catch(() => ({ gas: 1_000_000n, basis: "typical" as const }));

  const steps: Step[] = [];
  const add = (s: Omit<Step, "n">) => steps.push({ n: steps.length + 1, ...s });
  for (const s of stocks) {
    const supply = tokensFor(s) * TOKEN_SUPPLY_FACTOR;
    const g = await sepolia
      .estimateGas({ account: deployer, data: encodeDeployData({ abi: TEST_STOCK_ABI, bytecode: TEST_STOCK_BYTECODE as Hex, args: [s.testName, s.testSymbol, s.decimals, supply, deployer] }) })
      .catch(() => 650_000n);
    add({ what: `deploy ${s.testSymbol} "${s.testName}", ${s.decimals} decimals, supply ${supply}`, from: "deployer", to: "(new contract)", valueWei: 0n, gas: g, gasBasis: "estimated" });
  }
  for (const s of stocks) add({ what: `approve the router for ${s.testSymbol}`, from: "deployer", to: s.testSymbol, valueWei: 0n, gas: 50_000n, gasBasis: "typical" });
  for (const s of stocks)
    add({
      what: `addLiquidityETH ${s.testSymbol}/WETH: ${tokensFor(s)} units + ${formatEther(POOL_ETH)} ETH (1 ${s.testSymbol} = ${s.priceEthPerToken.toFixed(6)} ETH, ref $${s.referenceUsd})`,
      from: "deployer",
      to: "router",
      valueWei: POOL_ETH,
      gas: 300_000n,
      gasBasis: "typical",
    });
  add({ what: `deploy AlterVault(owner, agent, router, weth, perTradeLimit ${formatEther(PER_TRADE_LIMIT)} ETH, dailyCap ${formatEther(DAILY_CAP)} ETH)`, from: "deployer", to: "(new contract)", valueWei: 0n, gas: vaultGas.gas, gasBasis: vaultGas.basis });
  for (const s of stocks) add({ what: `vault.setTokenAllowed(${s.testSymbol}, true)`, from: "owner", to: "vault", valueWei: 0n, gas: 60_000n, gasBasis: "typical" });
  add({ what: `vault.deposit() ${formatEther(VAULT_DEPOSIT)} ETH`, from: "owner", to: "vault", valueWei: VAULT_DEPOSIT, gas: 50_000n, gasBasis: "typical" });

  const hash = createHash("sha256")
    .update(JSON.stringify({ steps: steps.map((s) => [s.what, s.from, s.valueWei.toString()]), router, weth, owner, agent, deployer }))
    .digest("hex")
    .slice(0, 16);
  return { steps, stocks, gasPrice, hash, owner, agent, deployer, vaultArgs };
}

async function preflight(client: PublicClient) {
  const id = await client.getChainId();
  if (id !== 84532) throw new Error(`chain id is ${id}, not 84532 (Base Sepolia). Refusing.`);
  const routerWeth = await client.readContract({ address: router, abi: routerAbi, functionName: "WETH" });
  if (routerWeth.toLowerCase() !== weth.toLowerCase()) throw new Error(`router.WETH() is ${routerWeth} but the weth argument is ${weth}. Refusing.`);
}

async function main() {
  await preflight(sepolia);
  const plan = await buildPlan();
  const total = plan.steps.reduce((a, s) => a + s.valueWei, 0n);
  const gasTotal = plan.steps.reduce((a, s) => a + s.gas, 0n);
  console.log(`chain 84532 ok, router.WETH() == weth ok (${weth}), gas price ${plan.gasPrice} wei\n`);
  for (const s of plan.steps)
    console.log(`${String(s.n).padStart(2)}. [${s.from}] ${s.what}\n      moves ${formatEther(s.valueWei)} ETH, gas ${s.gas} (${s.gasBasis}) ~ ${formatEther(s.gas * plan.gasPrice)} ETH`);
  console.log(`\nETH moved: ${formatEther(total)}   gas total ${gasTotal} ~ ${formatEther(gasTotal * plan.gasPrice)} ETH at current price`);
  console.log(`plan hash: ${plan.hash}`);
  if (!execute) {
    console.log("\nPlan only. Nothing was sent. To run: ALTER_PLAN_HASH=<hash> tsx base-deploy.ts --execute");
    return;
  }
  if (process.env.ALTER_PLAN_HASH !== plan.hash) throw new Error("ALTER_PLAN_HASH does not match this plan. Nothing sent.");
  await run(plan);
}

async function run(plan: Awaited<ReturnType<typeof buildPlan>>) {
  const deployer = privateKeyToAccount(env("DEPLOYER_KEY") as Hex);
  const owner = privateKeyToAccount(env("OWNER_KEY") as Hex);
  if (deployer.address.toLowerCase() !== plan.deployer.toLowerCase() || owner.address.toLowerCase() !== plan.owner.toLowerCase()) throw new Error("key does not match its address in .env.base");
  const dw = createWalletClient({ account: deployer, chain: baseSepolia, transport: http(rpc) });
  const ow = createWalletClient({ account: owner, chain: baseSepolia, transport: http(rpc) });
  const state: Record<string, string> = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  const wait = async (hash: Hex, label: string) => {
    const r = await sepolia.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    console.log(`  ok ${label}  https://sepolia.basescan.org/tx/${hash}`);
    return r;
  };
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 600);

  const tokens: Record<string, Address> = {};
  for (const s of plan.stocks) {
    const key = `token:${s.testSymbol}`;
    if (!state[key]) {
      const hash = await dw.deployContract({ abi: TEST_STOCK_ABI, bytecode: TEST_STOCK_BYTECODE as Hex, args: [s.testName, s.testSymbol, s.decimals, tokensFor(s) * TOKEN_SUPPLY_FACTOR, deployer.address] });
      state[key] = (await wait(hash, `deploy ${s.testSymbol}`)).contractAddress!;
      save();
    }
    tokens[s.testSymbol] = state[key] as Address;
  }
  for (const s of plan.stocks) {
    const key = `pool:${s.testSymbol}`;
    if (state[key]) continue;
    await wait(await dw.writeContract({ address: tokens[s.testSymbol]!, abi: erc20Abi, functionName: "approve", args: [router, tokensFor(s)] }), `approve ${s.testSymbol}`);
    const amt = tokensFor(s);
    await wait(
      await dw.writeContract({ address: router, abi: routerAbi, functionName: "addLiquidityETH", args: [tokens[s.testSymbol]!, amt, (amt * 99n) / 100n, (POOL_ETH * 99n) / 100n, deployer.address, deadline()], value: POOL_ETH }),
      `pool ${s.testSymbol}/WETH`,
    );
    state[key] = "done";
    save();
  }
  if (!state.vault) {
    const hash = await dw.deployContract({ abi: walletAbi, bytecode: VAULT_BYTECODE as Hex, args: plan.vaultArgs });
    const r = await wait(hash, "deploy AlterVault");
    state.vault = r.contractAddress!;
    state.vaultBlock = String(r.blockNumber);
    save();
  }
  const vault = state.vault as Address;
  for (const s of plan.stocks) {
    const key = `allow:${s.testSymbol}`;
    if (state[key]) continue;
    await wait(await ow.writeContract({ address: vault, abi: walletAbi, functionName: "setTokenAllowed", args: [tokens[s.testSymbol]!, true] }), `allow ${s.testSymbol}`);
    state[key] = "done";
    save();
  }
  if (!state.deposit) {
    await wait(await ow.writeContract({ address: vault, abi: walletAbi, functionName: "deposit", value: VAULT_DEPOSIT }), "deposit");
    state.deposit = "done";
    save();
  }
  console.log(`\nvault ${vault} (deploy block ${state.vaultBlock})\n${plan.stocks.map((s) => `${s.testSymbol} ${tokens[s.testSymbol]}`).join("\n")}`);
  console.log(`TEST_STOCKS=${JSON.stringify(plan.stocks.map((s) => ({ tokenId: tokens[s.testSymbol]!.toLowerCase(), symbol: s.testSymbol, name: s.testName })))}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
