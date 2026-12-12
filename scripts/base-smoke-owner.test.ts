import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEther, type Address, type Hex } from "viem";
import {
  assertDevEnv,
  createThrowawayOwner,
  describeSmokePlan,
  localBuildVaultDeployTx,
  planSmokeOwner,
  resolveBuildVaultDeployTx,
  setupOwnerVault,
  SMOKE_DAILY_CAP,
  SMOKE_PER_TRADE_LIMIT,
  type SmokeWallet,
} from "./base-smoke-owner.js";
import type { PlanClient } from "./deploy-plan.js";

const KNOWN_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const dev = { ALTER_ENV: "dev" };
const client = (chainId = 84532): PlanClient => ({
  getChainId: async () => chainId,
  getGasPrice: async () => 1_000_000n,
  readContract: async () => addr(1),
  estimateGas: async () => 900_000n,
});

test("refused in production, whichever variable says so", () => {
  assert.throws(() => assertDevEnv({ NODE_ENV: "production", ALTER_ENV: "dev" }), /production/);
  assert.throws(() => assertDevEnv({ ALTER_ENV: "production" }), /production/);
  assert.throws(() => createThrowawayOwner({ env: { NODE_ENV: "production" } }), /production/);
});
test("refused when neither variable says dev", () => {
  assert.throws(() => assertDevEnv({}), /ALTER_ENV=dev/);
  assert.throws(() => assertDevEnv({ NODE_ENV: "staging" }), /ALTER_ENV=dev/);
});
test("allowed in dev", () => {
  assertDevEnv({ ALTER_ENV: "dev" });
  assertDevEnv({ NODE_ENV: "development" });
});

test("each throwaway owner is fresh", () => {
  const a = createThrowawayOwner({ env: dev });
  const b = createThrowawayOwner({ env: dev });
  assert.notEqual(a.address, b.address);
});

test("the key never appears in the plan, the owner object or any logged output", async () => {
  const owner = createThrowawayOwner({ env: dev, generateKey: () => KNOWN_KEY });
  const plan = await planSmokeOwner(client(), { deployer: addr(2), owner: owner.address, agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6), addr(7), addr(8)] }, dev);
  const bare = KNOWN_KEY.slice(2);
  const printed = describeSmokePlan(plan) + JSON.stringify(plan, (_, v) => (typeof v === "bigint" ? v.toString() : v)) + String(owner.address);
  assert.ok(!printed.includes(bare));
  assert.ok(!JSON.stringify(owner).includes(bare));
  assert.ok(!Object.values(owner).some((v) => typeof v === "string" && v === KNOWN_KEY));
});

test("plan: fund, deploy, 3 allowlists, deposit; limits are 0.0002 / 0.002", async () => {
  const plan = await planSmokeOwner(client(), { deployer: addr(2), owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6), addr(7), addr(8)] }, dev);
  assert.equal(plan.steps.length, 6);
  assert.equal(plan.steps[0]!.from, "deployer");
  assert.ok(plan.steps.slice(1).every((s) => s.from === "owner"));
  assert.equal(SMOKE_PER_TRADE_LIMIT, parseEther("0.0002"));
  assert.equal(SMOKE_DAILY_CAP, parseEther("0.002"));
  assert.equal(plan.steps.at(-1)!.valueWei, parseEther("0.005"));
});

test("plan refuses a wrong chain and production", async () => {
  const input = { deployer: addr(2), owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6)] };
  await assert.rejects(planSmokeOwner(client(1), input, dev), /not 84532/);
  await assert.rejects(planSmokeOwner(client(), input, { NODE_ENV: "production" }), /production/);
});

test("uses an injected buildVaultDeployTx and reports the local TODO wrapper otherwise", async () => {
  let seen: Record<string, unknown> | undefined;
  const build = (a: Record<string, unknown>) => ((seen = a), { data: "0x1234" as Hex });
  const input = { deployer: addr(2), owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6)] };
  const plan = await planSmokeOwner(client(), { ...input, build: build as never }, dev);
  assert.equal(plan.deployDataSource, "injected");
  assert.equal(seen?.owner, addr(9));
  assert.equal(seen?.perTradeLimit, SMOKE_PER_TRADE_LIMIT);
  assert.equal(resolveBuildVaultDeployTx({}).source, "local-todo");
  assert.equal(resolveBuildVaultDeployTx({ buildVaultDeployTx: localBuildVaultDeployTx }).source, "@alter/chain");
});

test("setupOwnerVault sends deploy, 3 allowlists, deposit through the owner wallet only", async () => {
  const calls: string[] = [];
  const wallet: SmokeWallet = {
    sendTransaction: async (a) => (calls.push(`send:${a.data}`), "0xaa" as Hex),
    writeContract: async (a) => (calls.push(a.functionName), "0xbb" as Hex),
  };
  const rc = { waitForTransactionReceipt: async () => ({ status: "success", contractAddress: addr(0xff), blockNumber: 5n }) };
  const out = await setupOwnerVault(wallet, rc, { owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6), addr(7), addr(8)], build: () => ({ data: "0xabcd" as Hex }) }, dev);
  assert.equal(out.vault, addr(0xff));
  assert.deepEqual(calls, ["send:0xabcd", "setTokenAllowed", "setTokenAllowed", "setTokenAllowed", "deposit"]);
  await assert.rejects(setupOwnerVault(wallet, rc, { owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [] }, { NODE_ENV: "production" }), /production/);
});

test("setupOwnerVault adds the Builder Code suffix to vault calls only, never the deploy, and only when BUILDER_CODE is set", async () => {
  const run = async (env: Record<string, string | undefined>) => {
    const seen: { fn: string; suffix?: Hex }[] = [];
    const wallet: SmokeWallet = {
      sendTransaction: async (a) => (seen.push({ fn: "deploy", suffix: (a as { dataSuffix?: Hex }).dataSuffix }), "0xaa" as Hex),
      writeContract: async (a) => (seen.push({ fn: a.functionName, suffix: a.dataSuffix }), "0xbb" as Hex),
    };
    const rc = { waitForTransactionReceipt: async () => ({ status: "success", contractAddress: addr(0xff), blockNumber: 5n }) };
    await setupOwnerVault(wallet, rc, { owner: addr(9), agent: addr(3), router: addr(4), weth: addr(5), tokens: [addr(6)], build: () => ({ data: "0xabcd" as Hex }) }, { ...dev, ...env });
    return seen;
  };
  const suffix = "0x62635f62376b33703964610b0080218021802180218021802180218021";
  assert.deepEqual(await run({ BUILDER_CODE: "bc_b7k3p9da" }), [{ fn: "deploy", suffix: undefined }, { fn: "setTokenAllowed", suffix }, { fn: "deposit", suffix }]);
  assert.deepEqual(await run({ BUILDER_CODE: "" }), [{ fn: "deploy", suffix: undefined }, { fn: "setTokenAllowed", suffix: undefined }, { fn: "deposit", suffix: undefined }]);
});
