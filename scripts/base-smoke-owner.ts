// Throwaway test owner for the scripted smoke test (dev only). Library: imported by the smoke test, sends nothing on its own.
//
// The owner key is generated IN MEMORY with viem, never written to disk and never printed. The deployer funds it with a small ETH
// transfer, then the owner deploys ITS OWN vault through the same builder the browser uses (buildVaultDeployTx from @alter/chain),
// allowlists the three test tokens and deposits. Refuses to run unless ALTER_ENV / NODE_ENV says dev, and never in production.
import { encodeDeployData, formatEther, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import * as chain from "@alter/chain";
import { walletAbi, VAULT_BYTECODE } from "@alter/chain";
import { BASE_SEPOLIA_ID, TYPICAL_GAS, type PlanClient } from "./deploy-plan.js";

export const SMOKE_PER_TRADE_LIMIT = parseEther("0.0002");
export const SMOKE_DAILY_CAP = parseEther("0.002");
export const SMOKE_DEPOSIT = parseEther("0.005");
/** Covers the vault deploy, 3 allowlist calls, the deposit and an ownerSwap, with room; the deposit itself is funded on top. */
export const SMOKE_OWNER_GAS_ETH = parseEther("0.003");
export const SMOKE_OWNER_FUND = SMOKE_DEPOSIT + SMOKE_OWNER_GAS_ETH;

const DEV_VALUES = new Set(["dev", "development", "test"]);

/** Throws unless the process is explicitly dev/test. Production in either variable always refuses; unset refuses too. */
export function assertDevEnv(env: Record<string, string | undefined> = process.env): void {
  const alter = env.ALTER_ENV?.toLowerCase();
  const node = env.NODE_ENV?.toLowerCase();
  if (alter === "production" || alter === "prod" || node === "production") throw new Error("the throwaway test owner is refused in production.");
  if (!(alter && DEV_VALUES.has(alter)) && !(node && DEV_VALUES.has(node))) throw new Error("the throwaway test owner needs ALTER_ENV=dev (or NODE_ENV=development). Refusing.");
}

export interface ThrowawayOwner {
  /** Signing account. The raw key is not kept anywhere reachable from this object. */
  account: PrivateKeyAccount;
  address: Address;
}

/** A fresh owner, in memory only. `generateKey` exists so tests can inject a known key and check it never leaks. */
export function createThrowawayOwner(opts: { env?: Record<string, string | undefined>; generateKey?: () => Hex } = {}): ThrowawayOwner {
  assertDevEnv(opts.env ?? process.env);
  const account = privateKeyToAccount((opts.generateKey ?? generatePrivateKey)());
  return { account, address: account.address };
}

// ---- vault deploy transaction ----
export interface VaultDeployArgs {
  owner: Address;
  agent: Address;
  router: Address;
  weth: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}
export type BuildVaultDeployTx = (args: VaultDeployArgs) => { data: Hex };

/**
 * TODO: local fallback, used only while @alter/chain has no `buildVaultDeployTx`. Once it exports one (the same function the browser calls),
 * resolveBuildVaultDeployTx() picks it up automatically and this wrapper should be deleted.
 */
export const localBuildVaultDeployTx: BuildVaultDeployTx = (a) => ({
  data: encodeDeployData({ abi: walletAbi, bytecode: VAULT_BYTECODE as Hex, args: [a.owner, a.agent, a.router, a.weth, a.perTradeLimit, a.dailyCap] }),
});

/** @alter/chain's buildVaultDeployTx when present, else the local TODO wrapper. `source` says which. */
export function resolveBuildVaultDeployTx(mod: object = chain): { build: BuildVaultDeployTx; source: "@alter/chain" | "local-todo" } {
  const fn = (mod as { buildVaultDeployTx?: BuildVaultDeployTx }).buildVaultDeployTx;
  return typeof fn === "function" ? { build: fn, source: "@alter/chain" } : { build: localBuildVaultDeployTx, source: "local-todo" };
}

// ---- plan (no sends) ----
export interface SmokeStep {
  n: number;
  from: "deployer" | "owner";
  what: string;
  valueWei: bigint;
  gas: bigint;
  gasBasis: "estimated" | "typical";
}
export interface SmokeOwnerInput {
  deployer: Address;
  owner: Address;
  agent: Address;
  router: Address;
  weth: Address;
  tokens: Address[];
  fundWei?: bigint;
  depositWei?: bigint;
  build?: BuildVaultDeployTx;
}

/** Steps for fund, vault deploy, allowlist, deposit. Reads gas price and one deploy estimate; sends nothing. Refuses a wrong chain. */
export async function planSmokeOwner(client: PlanClient, input: SmokeOwnerInput, env: Record<string, string | undefined> = process.env) {
  assertDevEnv(env);
  const id = await client.getChainId();
  if (id !== BASE_SEPOLIA_ID) throw new Error(`chain id is ${id}, not ${BASE_SEPOLIA_ID} (Base Sepolia). Refusing.`);
  const build = input.build ?? resolveBuildVaultDeployTx().build;
  const fundWei = input.fundWei ?? SMOKE_OWNER_FUND;
  const depositWei = input.depositWei ?? SMOKE_DEPOSIT;
  const tx = build({ owner: input.owner, agent: input.agent, router: input.router, weth: input.weth, perTradeLimit: SMOKE_PER_TRADE_LIMIT, dailyCap: SMOKE_DAILY_CAP });
  const gasPrice = await client.getGasPrice();
  let deployGas = 1_000_000n;
  let basis: SmokeStep["gasBasis"] = "typical";
  try {
    deployGas = await client.estimateGas({ account: input.owner, data: tx.data });
    basis = "estimated";
  } catch {
    // unfunded owner: typical figure
  }
  const steps: SmokeStep[] = [];
  const add = (s: Omit<SmokeStep, "n">) => steps.push({ n: steps.length + 1, ...s });
  add({ from: "deployer", what: `transfer ${formatEther(fundWei)} ETH to the throwaway owner ${input.owner}`, valueWei: fundWei, gas: TYPICAL_GAS.transfer, gasBasis: "typical" });
  add({ from: "owner", what: `deploy own AlterVault (per-trade ${formatEther(SMOKE_PER_TRADE_LIMIT)} ETH, daily cap ${formatEther(SMOKE_DAILY_CAP)} ETH)`, valueWei: 0n, gas: deployGas, gasBasis: basis });
  input.tokens.forEach((t, i) => add({ from: "owner", what: `vault.setTokenAllowed(token ${i + 1} ${t}, true)`, valueWei: 0n, gas: 60_000n, gasBasis: "typical" }));
  add({ from: "owner", what: `vault.deposit() ${formatEther(depositWei)} ETH`, valueWei: depositWei, gas: 50_000n, gasBasis: "typical" });
  return { steps, gasPrice, deployDataSource: input.build ? "injected" : resolveBuildVaultDeployTx().source, valueTotalWei: steps.reduce((a, s) => a + s.valueWei, 0n) };
}

/** Human-readable plan text. Contains the owner ADDRESS only, never a key. */
export function describeSmokePlan(plan: Awaited<ReturnType<typeof planSmokeOwner>>): string {
  return [
    ...plan.steps.map((s) => `${String(s.n).padStart(2)}. [${s.from}] ${s.what}\n      moves ${formatEther(s.valueWei)} ETH, gas ${s.gas} (${s.gasBasis})`),
    `vault deploy data from: ${plan.deployDataSource}`,
  ].join("\n");
}

// ---- execution (only called by the later smoke test; never by tests) ----
export interface SmokeWallet {
  sendTransaction(args: { to?: Address; data?: Hex; value?: bigint }): Promise<Hex>;
  writeContract(args: { address: Address; abi: unknown; functionName: string; args?: unknown[]; value?: bigint; dataSuffix?: Hex }): Promise<Hex>;
}
export interface SmokeReceiptClient {
  waitForTransactionReceipt(args: { hash: Hex; timeout?: number }): Promise<{ status: string; contractAddress?: Address | null; blockNumber: bigint; gasUsed?: bigint; effectiveGasPrice?: bigint }>;
}

/** Deployer sends the throwaway owner a small ETH transfer. */
export async function fundOwner(deployerWallet: SmokeWallet, client: SmokeReceiptClient, owner: Address, wei: bigint = SMOKE_OWNER_FUND): Promise<Hex> {
  const hash = await deployerWallet.sendTransaction({ to: owner, value: wei });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") throw new Error(`funding the test owner reverted: ${hash}`);
  return hash;
}

/** Owner deploys its own vault via the browser's builder, allowlists the tokens, deposits. Returns the vault address. */
export async function setupOwnerVault(
  ownerWallet: SmokeWallet,
  client: SmokeReceiptClient,
  input: Omit<SmokeOwnerInput, "deployer" | "fundWei"> & { onTx?: (label: string, hash: Hex, receipt: Awaited<ReturnType<SmokeReceiptClient["waitForTransactionReceipt"]>>) => void },
  env: Record<string, string | undefined> = process.env,
): Promise<{ vault: Address; deployBlock: bigint; deployTx: Hex }> {
  assertDevEnv(env);
  const build = input.build ?? resolveBuildVaultDeployTx().build;
  const tx = build({ owner: input.owner, agent: input.agent, router: input.router, weth: input.weth, perTradeLimit: SMOKE_PER_TRADE_LIMIT, dailyCap: SMOKE_DAILY_CAP });
  const wait = async (hash: Hex, label: string) => {
    const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    input.onTx?.(label, hash, r);
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    return r;
  };
  // ERC-8021 Builder Code on the vault calls below; the deploy never carries it (trailing bytes would corrupt the constructor data).
  const dataSuffix = chain.builderDataSuffix(env.BUILDER_CODE);
  const attribution = dataSuffix ? { dataSuffix } : {};
  const deployTx = await ownerWallet.sendTransaction({ data: tx.data });
  const deployed = await wait(deployTx, "vault deploy");
  if (!deployed.contractAddress) throw new Error("vault deploy receipt has no contract address");
  const vault = deployed.contractAddress;
  for (const token of input.tokens) await wait(await ownerWallet.writeContract({ address: vault, abi: walletAbi, functionName: "setTokenAllowed", args: [token, true], ...attribution }), `allow ${token}`);
  await wait(await ownerWallet.writeContract({ address: vault, abi: walletAbi, functionName: "deposit", value: input.depositWei ?? SMOKE_DEPOSIT, ...attribution }), "deposit");
  return { vault, deployBlock: deployed.blockNumber, deployTx };
}
