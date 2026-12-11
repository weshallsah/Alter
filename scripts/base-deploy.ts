// Base Sepolia demo deploy, phase a (deployer key): three labelled test stocks and a WETH pool each on the Uniswap V2 router.
// The vault is NOT deployed here: each owner deploys their own from their wallet (the smoke test uses base-smoke-owner.ts).
//
//   tsx base-deploy.ts            prints the plan (every transaction, ETH moved, gas estimate) and a plan hash. Sends nothing.
//   tsx base-deploy.ts --execute  sends the transactions, but only with ALTER_PLAN_HASH=<hash the plan printed>.
//
// Only the DEPLOYER key is read, and only to --execute. Keys are never printed.
// Symbols, decimals and multipliers come from the Tokenized Stocks API (read-only GET); if it is unreachable the script says so and
// uses a clearly labelled fallback, and --execute refuses fallback data unless ALTER_ALLOW_FALLBACK=1.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeDeployData, formatEther, http, parseAbi, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { listTokenizedStocks } from "@alter/chain";
import { TEST_STOCK_ABI, TEST_STOCK_BYTECODE } from "./test-stock-bytecode.js";
import { loadEnvFiles } from "./load-env.js";
import {
  buildDeployedConfig,
  buildDeployPlan,
  fallbackBlocksExecute,
  loadStocks,
  preflight,
  sizeStock,
  type DeployPlan,
  type DeployPlanInput,
  type PlanClient,
  type StockInfo,
  type StockSources,
} from "./deploy-plan.js";

loadEnvFiles();

const env = (n: string, fallback?: string): string => {
  const v = process.env[n] || fallback;
  if (!v) {
    console.error(`${n} is not set`);
    process.exit(1);
  }
  return v;
};
const execute = process.argv.includes("--execute");

const POOL_ETH = parseEther(process.env.POOL_ETH || "0.01");
const AGENT_FUND = parseEther(process.env.AGENT_FUND_ETH || "0.01");
const MOVER_FUND = parseEther(process.env.MOVER_FUND_ETH || "0.02");
const TOKEN_SUPPLY_FACTOR = 3n; // minted per token, in multiples of what the pool takes; the rest stays with the deployer
const STATE_FILE = new URL("./.base-deploy-state.json", import.meta.url); // git-ignored
const DEPLOYED_JSON = new URL("../docs/base/deployed.json", import.meta.url); // public addresses only, safe to commit

const rpc = env("BASE_RPC_URL", "https://sepolia.base.org");
const router = env("V2_ROUTER") as Address;
const weth = env("WETH") as Address;
const stocksApi = process.env.TOKENIZED_STOCKS_API_URL || "https://api.coinbase.com/v1/tokenized-stocks";
const mainnetRpc = process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org";
const ethUsdFeed = process.env.CHAINLINK_ETH_USD_FEED as Address | undefined;

const sepolia = createPublicClient({ chain: baseSepolia, transport: http(rpc) });
const mainnet = createPublicClient({ chain: base, transport: http(mainnetRpc) });
const planClient = sepolia as unknown as PlanClient;

const routerAbi = parseAbi([
  "function WETH() view returns (address)",
  "function factory() view returns (address)",
  "function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256, uint256, uint256)",
]);
const factoryAbi = parseAbi(["function getPair(address,address) view returns (address)"]);
const erc20Abi = parseAbi(["function approve(address,uint256) returns (bool)"]);
const feedAbi = parseAbi(["function decimals() view returns (uint8)", "function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"]);

async function readFeed(feed: Address): Promise<number> {
  const [dec, round] = await Promise.all([
    mainnet.readContract({ address: feed, abi: feedAbi, functionName: "decimals" }),
    mainnet.readContract({ address: feed, abi: feedAbi, functionName: "latestRoundData" }),
  ]);
  return Number(round[1]) / 10 ** dec;
}

/** NAV feed address per mainnet token contract, from the API's nav-feeds endpoint (paged). */
async function loadNavFeeds(): Promise<Map<string, Address>> {
  const feeds = new Map<string, Address>();
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL(`${stocksApi.replace(/\/$/, "")}/nav-feeds`);
    url.searchParams.set("page_size", "500");
    if (token) url.searchParams.set("page_token", token);
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`nav-feeds HTTP ${res.status}`);
    const body = (await res.json()) as { nav_feeds?: { contract_address: string; nav_feed_address: string }[]; next_page_token?: string };
    for (const f of body.nav_feeds ?? []) feeds.set(f.contract_address.toLowerCase(), f.nav_feed_address as Address);
    token = body.next_page_token || undefined;
    if (!token) break;
  }
  return feeds;
}

let navFeeds: Promise<Map<string, Address>> | undefined;
const sources: StockSources = {
  listStocks: async () => (await listTokenizedStocks({ url: stocksApi })).map((s) => ({ symbol: s.symbol, decimals: s.decimals, multiplier: s.multiplier, contractAddress: s.contract_address })),
  navUsd: async (s) => {
    navFeeds ??= loadNavFeeds();
    const feed = (await navFeeds).get((s.contractAddress ?? "").toLowerCase());
    if (!feed) throw new Error(`no NAV feed for ${s.symbol}`);
    return readFeed(feed);
  },
  ethUsd: async () => {
    if (!ethUsdFeed) throw new Error("CHAINLINK_ETH_USD_FEED is not set");
    return readFeed(ethUsdFeed);
  },
};

// ---- saved state (git-ignored): the plan that was shown, and what has been sent ----
interface SavedPlan {
  hash: string;
  stocks: StockInfo[];
  poolEthWei: string;
  agentFundWei: string;
  moverFundWei: string;
}
interface State {
  plan?: SavedPlan;
  tokens: Record<string, string>;
  pairs: Record<string, string>;
  done: Record<string, boolean>;
}
const loadState = (): State => (existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as State) : { tokens: {}, pairs: {}, done: {} });
const saveState = (s: State) => writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

const planInput = (stocks: StockInfo[], p: { poolEthWei: bigint; agentFundWei: bigint; moverFundWei: bigint }): DeployPlanInput => ({
  deployer: env("DEPLOYER_ADDRESS") as Address,
  agent: env("AGENT_ADDRESS") as Address,
  marketMover: process.env.MARKET_MOVER_ADDRESS as Address | undefined,
  router,
  weth,
  stocks,
  poolEth: p.poolEthWei,
  agentFundWei: p.agentFundWei,
  moverFundWei: p.moverFundWei,
  tokenDeployData: (s, deployer) =>
    encodeDeployData({ abi: TEST_STOCK_ABI, bytecode: TEST_STOCK_BYTECODE as Hex, args: [s.testName, s.testSymbol, s.decimals, BigInt(s.supplyUnits), deployer] }),
});

function printPlan(plan: DeployPlan) {
  console.log(`chain 84532 ok, router.WETH() == WETH ok (${weth}), gas price ${plan.gasPrice} wei\n`);
  for (const s of plan.steps) console.log(`${String(s.n).padStart(2)}. [${s.from}] ${s.what}\n      moves ${formatEther(s.valueWei)} ETH, gas ${s.gas} (${s.gasBasis}) ~ ${formatEther(s.gas * plan.gasPrice)} ETH`);
  console.log(`\nETH moved: ${formatEther(plan.valueTotalWei)}   gas total ${plan.gasTotal} ~ ${formatEther(plan.gasTotal * plan.gasPrice)} ETH at current price`);
  console.log(`plan hash: ${plan.hash}`);
}

async function main() {
  await preflight(planClient, { router, weth, routerAbi });
  const state = loadState();
  const amounts = { poolEthWei: POOL_ETH, agentFundWei: AGENT_FUND, moverFundWei: MOVER_FUND };

  if (!execute) {
    const stocks = (await loadStocks(sources)).map((s) => sizeStock(s, POOL_ETH, TOKEN_SUPPLY_FACTOR));
    const plan = await buildDeployPlan(planClient, planInput(stocks, amounts));
    printPlan(plan);
    state.plan = { hash: plan.hash, stocks, poolEthWei: POOL_ETH.toString(), agentFundWei: AGENT_FUND.toString(), moverFundWei: MOVER_FUND.toString() };
    saveState(state);
    console.log("\nPlan only. Nothing was sent. To run: ALTER_PLAN_HASH=<hash> tsx base-deploy.ts --execute");
    return;
  }

  // Execute exactly the plan that was shown: rebuilt from the saved sizing, never from a fresh price read.
  const saved = state.plan;
  if (!saved) throw new Error("no saved plan. Run without --execute first. Nothing sent.");
  const plan = await buildDeployPlan(planClient, planInput(saved.stocks, { poolEthWei: BigInt(saved.poolEthWei), agentFundWei: BigInt(saved.agentFundWei), moverFundWei: BigInt(saved.moverFundWei) }));
  printPlan(plan);
  if (plan.hash !== saved.hash) throw new Error("saved plan no longer matches its hash (addresses changed?). Re-run the plan. Nothing sent.");
  if (process.env.ALTER_PLAN_HASH !== plan.hash) throw new Error("ALTER_PLAN_HASH does not match this plan. Nothing sent.");
  const blocked = fallbackBlocksExecute(saved.stocks, process.env);
  if (blocked) throw new Error(blocked);
  await run(saved, state);
}

async function run(saved: SavedPlan, state: State) {
  const deployer = privateKeyToAccount(env("DEPLOYER_KEY") as Hex);
  if (deployer.address.toLowerCase() !== env("DEPLOYER_ADDRESS").toLowerCase()) throw new Error("DEPLOYER_KEY does not match DEPLOYER_ADDRESS in .env.base");
  const dw = createWalletClient({ account: deployer, chain: baseSepolia, transport: http(rpc) });
  const save = () => saveState(state);
  const wait = async (hash: Hex, label: string) => {
    const r = await sepolia.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    console.log(`  ok ${label}  https://sepolia.basescan.org/tx/${hash}`);
    return r;
  };
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 600);
  const poolEth = BigInt(saved.poolEthWei);

  for (const s of saved.stocks) {
    if (state.tokens[s.testSymbol]) continue;
    const hash = await dw.deployContract({ abi: TEST_STOCK_ABI, bytecode: TEST_STOCK_BYTECODE as Hex, args: [s.testName, s.testSymbol, s.decimals, BigInt(s.supplyUnits), deployer.address] });
    state.tokens[s.testSymbol] = (await wait(hash, `deploy ${s.testSymbol}`)).contractAddress!;
    save();
  }
  for (const s of saved.stocks) {
    if (state.done[`pool:${s.testSymbol}`]) continue;
    const token = state.tokens[s.testSymbol] as Address;
    const amt = BigInt(s.poolUnits);
    await wait(await dw.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [router, amt] }), `approve ${s.testSymbol}`);
    await wait(
      await dw.writeContract({ address: router, abi: routerAbi, functionName: "addLiquidityETH", args: [token, amt, (amt * 99n) / 100n, (poolEth * 99n) / 100n, deployer.address, deadline()], value: poolEth }),
      `pool ${s.testSymbol}/WETH`,
    );
    state.done[`pool:${s.testSymbol}`] = true;
    save();
  }
  const transfers: [string, string | undefined, string][] = [
    ["fund:agent", process.env.AGENT_ADDRESS, saved.agentFundWei],
    ["fund:mover", process.env.MARKET_MOVER_ADDRESS, saved.moverFundWei],
  ];
  for (const [key, to, wei] of transfers) {
    if (state.done[key] || BigInt(wei) === 0n || !to) continue;
    await wait(await dw.sendTransaction({ to: to as Address, value: BigInt(wei) }), key);
    state.done[key] = true;
    save();
  }

  const factory = (await sepolia.readContract({ address: router, abi: routerAbi, functionName: "factory" })) as Address;
  for (const s of saved.stocks) state.pairs[s.testSymbol] = await sepolia.readContract({ address: factory, abi: factoryAbi, functionName: "getPair", args: [weth, state.tokens[s.testSymbol] as Address] });
  save();
  const config = buildDeployedConfig({ router, weth, stocks: saved.stocks, tokens: state.tokens as Record<string, Address>, pairs: state.pairs as Record<string, Address> });
  writeFileSync(DEPLOYED_JSON, JSON.stringify(config, null, 2) + "\n");
  console.log(`\nwrote docs/base/deployed.json (public addresses only)\n${saved.stocks.map((s) => `${s.testSymbol} ${state.tokens[s.testSymbol]}`).join("\n")}`);
  console.log(`TEST_STOCKS=${JSON.stringify(saved.stocks.map((s) => ({ tokenId: state.tokens[s.testSymbol]!.toLowerCase(), symbol: s.testSymbol, name: s.testName })))}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
