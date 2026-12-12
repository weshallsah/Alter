// Pure parts of the Base Sepolia test-token deploy (phase a): guards, stock data with a loud fallback, sizing, the plan and its hash.
// No file or network access of its own: the client and the data sources are passed in, so tests can mock them.
import { createHash } from "node:crypto";
import { formatEther, type Address } from "viem";

export const BASE_SEPOLIA_ID = 84532;
export const STOCK_SYMBOLS = ["AAPL", "NVDA", "TSLA"] as const;
export const TYPICAL_GAS = { transfer: 21_000n, approve: 50_000n, addLiquidityETH: 300_000n, tokenDeploy: 650_000n } as const;

/** The slice of a viem PublicClient the planner needs. A mock implements these four. */
export interface PlanClient {
  getChainId(): Promise<number>;
  getGasPrice(): Promise<bigint>;
  readContract(args: { address: Address; abi: unknown; functionName: string; args?: unknown[] }): Promise<unknown>;
  estimateGas(args: { account: Address; data?: `0x${string}`; to?: Address; value?: bigint }): Promise<bigint>;
}

/** Refuses unless the client is on Base Sepolia (84532) and router.WETH() equals the WETH env. Run before anything else. */
export async function preflight(client: PlanClient, input: { router: Address; weth: Address; routerAbi: unknown }): Promise<void> {
  const id = await client.getChainId();
  if (id !== BASE_SEPOLIA_ID) throw new Error(`chain id is ${id}, not ${BASE_SEPOLIA_ID} (Base Sepolia). Refusing.`);
  const routerWeth = (await client.readContract({ address: input.router, abi: input.routerAbi, functionName: "WETH" })) as string;
  if (routerWeth.toLowerCase() !== input.weth.toLowerCase()) throw new Error(`router.WETH() is ${routerWeth} but the WETH env is ${input.weth}. Refusing.`);
}

// ---- stock data ----
export interface StockMeta {
  symbol: string;
  decimals: number;
  multiplier: number;
  /** Mainnet contract address of the real tokenized stock (used to find its NAV feed). */
  contractAddress?: Address;
}
export interface StockSources {
  /** Tokenized Stocks API list (read-only GET, paged). Throws when unreachable. */
  listStocks(): Promise<StockMeta[]>;
  /** Reference price of one token in USD (mainnet NAV feed). Throws when unavailable. */
  navUsd(stock: StockMeta): Promise<number>;
  /** ETH price in USD. Throws when unavailable. */
  ethUsd(): Promise<number>;
}
export type DataSource = "api" | "fallback";
export interface StockInfo {
  symbol: string;
  testSymbol: string;
  testName: string;
  decimals: number;
  multiplier: number;
  referenceUsd: number;
  ethUsd: number;
  priceEthPerToken: number;
  metaSource: DataSource;
  priceSource: DataSource;
  /** Tokens put in the pool, in the token's smallest unit (decimal string; set by sizeStock). */
  poolUnits: string;
  /** Total supply minted to the deployer, smallest unit (decimal string). */
  supplyUnits: string;
}

/** Documented fallback used ONLY when the API or a feed is unreachable. Loudly logged, and execute refuses it without ALTER_ALLOW_FALLBACK=1. */
export const FALLBACK_STOCK_DATA: Record<string, { decimals: number; multiplier: number; referenceUsd: number }> = {
  AAPL: { decimals: 8, multiplier: 1, referenceUsd: 200 },
  NVDA: { decimals: 8, multiplier: 1, referenceUsd: 150 },
  TSLA: { decimals: 8, multiplier: 1, referenceUsd: 300 },
};
export const FALLBACK_ETH_USD = 3000;

export const testNameOf = (symbol: string) => `Test ${symbol} (testnet, not a real stock)`;
export const testSymbolOf = (symbol: string) => `t${symbol}`;
/** The API lists symbols with a trailing "c" (AAPLc); the base ticker is what we match. */
export const baseTicker = (apiSymbol: string) => apiSymbol.replace(/c$/, "");

/** Symbols, decimals, multipliers from the API; reference prices from its NAV feeds. Any failure falls back loudly through `log`. */
export async function loadStocks(sources: StockSources, log: (msg: string) => void = console.warn): Promise<StockInfo[]> {
  let list: StockMeta[] | undefined;
  try {
    list = await sources.listStocks();
  } catch (e) {
    log(`WARNING: Tokenized Stocks API unreachable (${e instanceof Error ? e.message : String(e)}). Using the built-in FALLBACK decimals/multipliers/prices for ${STOCK_SYMBOLS.join(", ")}. These are NOT live values.`);
  }
  let ethUsd: number;
  let ethSource: DataSource = "api";
  try {
    ethUsd = await sources.ethUsd();
  } catch (e) {
    ethUsd = FALLBACK_ETH_USD;
    ethSource = "fallback";
    log(`WARNING: ETH/USD feed unavailable (${e instanceof Error ? e.message : String(e)}). Using FALLBACK ETH price $${ethUsd}. NOT a live value.`);
  }
  const out: StockInfo[] = [];
  for (const symbol of STOCK_SYMBOLS) {
    const fb = FALLBACK_STOCK_DATA[symbol]!;
    const found = list?.find((x) => baseTicker(x.symbol) === symbol);
    if (list && !found) log(`WARNING: ${symbol} is not in the Tokenized Stocks API list. Using FALLBACK metadata for it.`);
    const meta: StockMeta = found ?? { symbol, decimals: fb.decimals, multiplier: fb.multiplier };
    let referenceUsd = fb.referenceUsd;
    let priceSource: DataSource = "fallback";
    if (found) {
      try {
        const v = await sources.navUsd(found);
        if (!Number.isFinite(v) || v <= 0) throw new Error(`NAV price ${v} is not usable`);
        referenceUsd = v;
        priceSource = "api";
      } catch (e) {
        log(`WARNING: no reference price for ${symbol} (${e instanceof Error ? e.message : String(e)}). Using FALLBACK $${referenceUsd}. NOT a live value.`);
      }
    }
    out.push({
      symbol,
      testSymbol: testSymbolOf(symbol),
      testName: testNameOf(symbol),
      decimals: meta.decimals,
      multiplier: meta.multiplier,
      referenceUsd,
      ethUsd,
      priceEthPerToken: referenceUsd / ethUsd,
      metaSource: found ? "api" : "fallback",
      priceSource: ethSource === "fallback" ? "fallback" : priceSource,
      poolUnits: "0",
      supplyUnits: "0",
    });
  }
  return out;
}

/** Sets poolUnits (tokens that match poolEth at the reference price) and supplyUnits (poolUnits x supplyFactor). */
export function sizeStock(s: StockInfo, poolEth: bigint, supplyFactor: bigint): StockInfo {
  if (!(s.priceEthPerToken > 0) || !Number.isFinite(s.priceEthPerToken)) throw new Error(`${s.symbol}: reference price is not usable`);
  const whole = Number(formatEther(poolEth)) / s.priceEthPerToken;
  const pool = BigInt(Math.round(whole * 10 ** s.decimals));
  if (pool <= 0n) throw new Error(`${s.symbol}: pool would hold 0 tokens`);
  return { ...s, poolUnits: pool.toString(), supplyUnits: (pool * supplyFactor).toString() };
}

// ---- plan ----
export type StepKind = "deploy-token" | "approve" | "add-liquidity" | "fund-agent" | "fund-mover";
export interface Step {
  n: number;
  kind: StepKind;
  what: string;
  from: "deployer";
  to: string;
  valueWei: bigint;
  gas: bigint;
  gasBasis: "estimated" | "typical";
}
export interface DeployPlanInput {
  deployer: Address;
  agent: Address;
  marketMover?: Address;
  router: Address;
  weth: Address;
  stocks: StockInfo[];
  poolEth: bigint;
  agentFundWei: bigint;
  moverFundWei: bigint;
  /** Builds the init data for one token deploy (so tests need no bytecode). */
  tokenDeployData(s: StockInfo, deployer: Address): `0x${string}`;
}
export interface DeployPlan {
  steps: Step[];
  gasPrice: bigint;
  hash: string;
  valueTotalWei: bigint;
  gasTotal: bigint;
}

export async function buildDeployPlan(client: PlanClient, input: DeployPlanInput): Promise<DeployPlan> {
  const gasPrice = await client.getGasPrice();
  const steps: Step[] = [];
  const add = (s: Omit<Step, "n" | "from">) => steps.push({ n: steps.length + 1, from: "deployer", ...s });
  for (const s of input.stocks) {
    let gas: bigint = TYPICAL_GAS.tokenDeploy;
    let gasBasis: Step["gasBasis"] = "typical";
    try {
      gas = await client.estimateGas({ account: input.deployer, data: input.tokenDeployData(s, input.deployer) });
      gasBasis = "estimated";
    } catch {
      // unfunded deployer or node refusal: keep the typical figure and say so
    }
    add({ kind: "deploy-token", what: `deploy ${s.testSymbol} "${s.testName}", ${s.decimals} decimals, supply ${s.supplyUnits}`, to: "(new contract)", valueWei: 0n, gas, gasBasis });
  }
  for (const s of input.stocks) add({ kind: "approve", what: `approve the router for ${s.testSymbol}`, to: s.testSymbol, valueWei: 0n, gas: TYPICAL_GAS.approve, gasBasis: "typical" });
  for (const s of input.stocks)
    add({
      kind: "add-liquidity",
      what: `addLiquidityETH ${s.testSymbol}/WETH: ${s.poolUnits} units + ${formatEther(input.poolEth)} ETH (1 ${s.testSymbol} = ${s.priceEthPerToken.toFixed(6)} ETH, ref $${s.referenceUsd}, price source ${s.priceSource})`,
      to: "router",
      valueWei: input.poolEth,
      gas: TYPICAL_GAS.addLiquidityETH,
      gasBasis: "typical",
    });
  if (input.agentFundWei > 0n) add({ kind: "fund-agent", what: `transfer ${formatEther(input.agentFundWei)} ETH to the agent (gas for trades)`, to: input.agent, valueWei: input.agentFundWei, gas: TYPICAL_GAS.transfer, gasBasis: "typical" });
  if (input.moverFundWei > 0n && input.marketMover) add({ kind: "fund-mover", what: `transfer ${formatEther(input.moverFundWei)} ETH to the market mover`, to: input.marketMover, valueWei: input.moverFundWei, gas: TYPICAL_GAS.transfer, gasBasis: "typical" });

  const hash = planHash(steps, input);
  return {
    steps,
    gasPrice,
    hash,
    valueTotalWei: steps.reduce((a, s) => a + s.valueWei, 0n),
    gasTotal: steps.reduce((a, s) => a + s.gas, 0n),
  };
}

/** sha256 over what is committed to (not gas figures, which drift): steps, addresses, stock sizing. */
export function planHash(steps: Step[], input: Pick<DeployPlanInput, "router" | "weth" | "deployer" | "agent" | "marketMover" | "stocks">): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        steps: steps.map((s) => [s.kind, s.what, s.to, s.valueWei.toString()]),
        router: input.router.toLowerCase(),
        weth: input.weth.toLowerCase(),
        deployer: input.deployer.toLowerCase(),
        agent: input.agent.toLowerCase(),
        marketMover: input.marketMover?.toLowerCase() ?? null,
        stocks: input.stocks.map((s) => [s.testSymbol, s.testName, s.decimals, s.poolUnits, s.supplyUnits]),
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

/** True when real execution may proceed with this stock data: live data, or ALTER_ALLOW_FALLBACK=1. */
export function fallbackBlocksExecute(stocks: StockInfo[], env: Record<string, string | undefined>): string | null {
  const bad = stocks.filter((s) => s.metaSource === "fallback" || s.priceSource === "fallback");
  if (bad.length === 0 || env.ALTER_ALLOW_FALLBACK === "1") return null;
  return `stock data for ${bad.map((s) => s.symbol).join(", ")} is FALLBACK, not live. Set ALTER_ALLOW_FALLBACK=1 to deploy with it anyway.`;
}

// ---- committed-safe config ----
export interface DeployedConfig {
  chainId: number;
  router: Address;
  weth: Address;
  tokens: { symbol: string; name: string; address: Address; decimals: number; pair?: Address; referenceUsd: number; priceSource: DataSource }[];
  note: string;
}
/** Public addresses only: no keys, no wallet addresses other than contracts. */
export function buildDeployedConfig(input: { router: Address; weth: Address; stocks: StockInfo[]; tokens: Record<string, Address>; pairs: Record<string, Address | undefined> }): DeployedConfig {
  return {
    chainId: BASE_SEPOLIA_ID,
    router: input.router,
    weth: input.weth,
    tokens: input.stocks.map((s) => ({
      symbol: s.testSymbol,
      name: s.testName,
      address: input.tokens[s.testSymbol]!,
      decimals: s.decimals,
      pair: input.pairs[s.testSymbol],
      referenceUsd: s.referenceUsd,
      priceSource: s.priceSource,
    })),
    note: "Test tokens on Base Sepolia. Not real stocks, no investment advice. The vault is deployed per owner in the browser, not here.",
  };
}
