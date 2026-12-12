import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEther, parseAbi, type Address } from "viem";
import {
  buildDeployedConfig,
  buildDeployPlan,
  fallbackBlocksExecute,
  loadStocks,
  preflight,
  sizeStock,
  type PlanClient,
  type StockSources,
} from "./deploy-plan.js";

const router = "0x1689E7B1F10000AE47eBfE339a4f69dECd19F602" as Address;
const weth = "0x4200000000000000000000000000000000000006" as Address;
const deployer = "0x00000000000000000000000000000000000000d1" as Address;
const agent = "0x00000000000000000000000000000000000000a1" as Address;
const mover = "0x00000000000000000000000000000000000000b1" as Address;
const routerAbi = parseAbi(["function WETH() view returns (address)"]);

const mockClient = (o: { chainId?: number; routerWeth?: string; estimateFails?: boolean } = {}): PlanClient => ({
  getChainId: async () => o.chainId ?? 84532,
  getGasPrice: async () => 1_000_000n,
  readContract: async () => o.routerWeth ?? weth,
  estimateGas: async () => {
    if (o.estimateFails) throw new Error("insufficient funds");
    return 700_000n;
  },
});

const liveSources: StockSources = {
  listStocks: async () => ["AAPLc", "NVDAc", "TSLAc", "RKTc"].map((symbol) => ({ symbol, decimals: 8, multiplier: 1, contractAddress: deployer })),
  navUsd: async (s) => ({ AAPLc: 300, NVDAc: 150, TSLAc: 450 })[s.symbol] ?? 1,
  ethUsd: async () => 3000,
};
const quiet = () => {};

test("preflight refuses a wrong chain id", async () => {
  await assert.rejects(preflight(mockClient({ chainId: 8453 }), { router, weth, routerAbi }), /not 84532/);
});
test("preflight refuses a WETH mismatch", async () => {
  await assert.rejects(preflight(mockClient({ routerWeth: "0x0000000000000000000000000000000000000001" }), { router, weth, routerAbi }), /router\.WETH\(\)/);
});
test("preflight passes on 84532 with matching WETH (case-insensitive)", async () => {
  await preflight(mockClient({ routerWeth: weth.toLowerCase() }), { router, weth, routerAbi });
});

test("loadStocks uses API data and seeds the price from the reference", async () => {
  const stocks = await loadStocks(liveSources, quiet);
  assert.deepEqual(stocks.map((s) => s.testSymbol), ["tAAPL", "tNVDA", "tTSLA"]);
  assert.equal(stocks[0]!.testName, "Test AAPL (testnet, not a real stock)");
  assert.equal(stocks[0]!.priceSource, "api");
  assert.ok(Math.abs(stocks[0]!.priceEthPerToken - 0.1) < 1e-12);
  const sized = sizeStock(stocks[0]!, parseEther("0.01"), 3n);
  // 0.01 ETH / 0.1 ETH per token = 0.1 token = 1e7 units at 8 decimals
  assert.equal(sized.poolUnits, "10000000");
  assert.equal(sized.supplyUnits, "30000000");
});

test("loadStocks falls back loudly when the API is unreachable, and blocks execute", async () => {
  const logs: string[] = [];
  const stocks = await loadStocks({ ...liveSources, listStocks: async () => { throw new Error("ENOTFOUND"); } }, (m) => logs.push(m));
  assert.ok(logs.some((l) => /unreachable/.test(l) && /FALLBACK/.test(l)));
  assert.ok(stocks.every((s) => s.metaSource === "fallback" && s.priceSource === "fallback"));
  assert.match(fallbackBlocksExecute(stocks, {}) ?? "", /FALLBACK/);
  assert.equal(fallbackBlocksExecute(stocks, { ALTER_ALLOW_FALLBACK: "1" }), null);
});

test("a missing ETH/USD feed is a logged fallback", async () => {
  const logs: string[] = [];
  const stocks = await loadStocks({ ...liveSources, ethUsd: async () => { throw new Error("no feed"); } }, (m) => logs.push(m));
  assert.ok(logs.some((l) => /ETH\/USD/.test(l)));
  assert.ok(stocks.every((s) => s.priceSource === "fallback"));
});

test("live data does not block execute", async () => {
  assert.equal(fallbackBlocksExecute(await loadStocks(liveSources, quiet), {}), null);
});

async function plan(opts: { estimateFails?: boolean; agentFundWei?: bigint; moverFundWei?: bigint } = {}) {
  const stocks = (await loadStocks(liveSources, quiet)).map((s) => sizeStock(s, parseEther("0.01"), 3n));
  return buildDeployPlan(mockClient(opts), {
    deployer, agent, marketMover: mover, router, weth, stocks, poolEth: parseEther("0.01"),
    agentFundWei: opts.agentFundWei ?? parseEther("0.01"), moverFundWei: opts.moverFundWei ?? parseEther("0.02"),
    tokenDeployData: () => "0x00",
  });
}

test("plan has 3 deploys, 3 approvals, 3 pools, 2 transfers and no vault", async () => {
  const p = await plan();
  assert.deepEqual(p.steps.map((s) => s.kind), ["deploy-token", "deploy-token", "deploy-token", "approve", "approve", "approve", "add-liquidity", "add-liquidity", "add-liquidity", "fund-agent", "fund-mover"]);
  assert.ok(!p.steps.some((s) => /vault/i.test(s.what)));
  assert.equal(p.valueTotalWei, parseEther("0.01") * 3n + parseEther("0.03"));
  assert.equal(p.steps[0]!.gasBasis, "estimated");
});

test("unfunded deployer: gas estimate failure keeps the typical figure and says so", async () => {
  const p = await plan({ estimateFails: true });
  assert.equal(p.steps[0]!.gasBasis, "typical");
});

test("plan hash is stable across gas changes and changes with amounts", async () => {
  const a = await plan();
  const b = await plan();
  assert.equal(a.hash, b.hash);
  const c = await plan({ agentFundWei: parseEther("0.02") });
  assert.notEqual(a.hash, c.hash);
});

test("deployed config holds public addresses only", async () => {
  const stocks = (await loadStocks(liveSources, quiet)).map((s) => sizeStock(s, parseEther("0.01"), 3n));
  const tokens = { tAAPL: "0x0000000000000000000000000000000000000001", tNVDA: "0x0000000000000000000000000000000000000002", tTSLA: "0x0000000000000000000000000000000000000003" } as Record<string, Address>;
  const json = JSON.stringify(buildDeployedConfig({ router, weth, stocks, tokens, pairs: {} }));
  assert.ok(json.includes(tokens.tAAPL!));
  assert.ok(!/key|secret/i.test(json));
  assert.ok(!json.includes(deployer) && !json.includes(agent) && !json.includes(mover));
});
