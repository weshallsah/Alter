import { requireEnv, type Address } from "./env.js";
import { VAULT_BYTECODE } from "./vault-bytecode.js";
import { deployWallet, makeWalletClient } from "./wallet.js";

export { VAULT_BYTECODE };

export interface VaultDeployInput {
  owner: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

export interface VaultDeployed {
  /** The vault address (same value as `address`; the name is kept to limit churn). */
  contractId: string;
  address: Address;
  txHash: `0x${string}`;
  blockNumber: bigint;
}

/** Which key pays for and sends vault deploys. */
export interface Deployer {
  key: string;
  /** "deployer" when DEPLOYER_KEY is set, else "agent". */
  source: "deployer" | "agent";
}

/** DEPLOYER_KEY when set, so the agent's trading key does not also pay for deploys; else AGENT_KEY. */
export function deployerOf(env: NodeJS.ProcessEnv = process.env): Deployer {
  if (env.DEPLOYER_KEY) return { key: env.DEPLOYER_KEY, source: "deployer" };
  if (!env.AGENT_KEY) throw new Error("AGENT_KEY is not set. See .env.example.");
  return { key: env.AGENT_KEY, source: "agent" };
}

/** Env names a vault deploy needs that are not set. The agent key is needed only without a deployer key. */
export function missingDeployEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const names = ["AGENT_ADDRESS", "V2_ROUTER", "WETH", "BASE_RPC_URL", env.DEPLOYER_KEY ? "DEPLOYER_KEY" : "AGENT_KEY"];
  return names.filter((name) => !env[name]);
}

/**
 * Deploy an AlterVault for `owner` with the agent as its agent. Sent and paid by the deployer key (see deployerOf).
 * Reads AGENT_ADDRESS, V2_ROUTER, WETH and BASE_RPC_URL.
 */
export async function deployVaultWithAgent(input: VaultDeployInput, env: NodeJS.ProcessEnv = process.env): Promise<VaultDeployed> {
  const need = (name: string) => env[name] || requireEnv(name);
  return deployWallet(makeWalletClient(deployerOf(env).key), {
    bytecode: VAULT_BYTECODE,
    owner: input.owner,
    agent: need("AGENT_ADDRESS") as Address,
    router: need("V2_ROUTER") as Address,
    weth: need("WETH") as Address,
    perTradeLimit: input.perTradeLimit,
    dailyCap: input.dailyCap,
  });
}
