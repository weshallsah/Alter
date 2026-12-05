import { requireEnv } from "./env.js";
import { getAccount, idToAddress, type Address } from "./mirror.js";
import { VAULT_BYTECODE } from "./vault-bytecode.js";
import { deployWallet } from "./wallet.js";

export { VAULT_BYTECODE };

export interface VaultDeployInput {
  owner: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
}

export interface VaultDeployed {
  contractId: string;
  address: Address;
  txHash: `0x${string}`;
}

/** Which key pays for and sends vault deploys. */
export interface Deployer {
  key: string;
  /** "deployer" when DEPLOYER_ACCOUNT_ID and DEPLOYER_KEY are set, else "agent". */
  source: "deployer" | "agent";
}

/** DEPLOYER_KEY when set (with DEPLOYER_ACCOUNT_ID), so the agent's trading key does not also pay for deploys; else AGENT_KEY. */
export function deployerOf(env: NodeJS.ProcessEnv = process.env): Deployer {
  const id = env.DEPLOYER_ACCOUNT_ID;
  const key = env.DEPLOYER_KEY;
  if (id || key) {
    if (!id || !key) throw new Error("Set both DEPLOYER_ACCOUNT_ID and DEPLOYER_KEY, or neither. See .env.example.");
    return { key, source: "deployer" };
  }
  const agentKey = env.AGENT_KEY;
  if (!agentKey) throw new Error("AGENT_KEY is not set. See .env.example.");
  return { key: agentKey, source: "agent" };
}

/** Env names a vault deploy needs that are not set. The agent key is needed only without a deployer. */
export function missingDeployEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const names = ["AGENT_ACCOUNT_ID", "SAUCERSWAP_ROUTER", "WHBAR_TOKEN_ID", "HEDERA_RPC_URL"];
  names.push(...(env.DEPLOYER_ACCOUNT_ID || env.DEPLOYER_KEY ? ["DEPLOYER_ACCOUNT_ID", "DEPLOYER_KEY"] : ["AGENT_KEY"]));
  return names.filter((name) => !env[name]);
}

/**
 * Deploy an AlterVault for `owner` with the agent as its agent. Sent and paid by
 * the deployer key (see deployerOf). Reads AGENT_ACCOUNT_ID, SAUCERSWAP_ROUTER,
 * WHBAR_TOKEN_ID and HEDERA_RPC_URL.
 */
export async function deployVaultWithAgent(input: VaultDeployInput, env: NodeJS.ProcessEnv = process.env): Promise<VaultDeployed> {
  const need = (name: string) => env[name] || requireEnv(name);
  const agent = (await getAccount(need("AGENT_ACCOUNT_ID"))).evm_address;
  return deployWallet(deployerOf(env).key, {
    bytecode: VAULT_BYTECODE,
    owner: input.owner,
    agent,
    router: need("SAUCERSWAP_ROUTER") as Address,
    whbar: idToAddress(need("WHBAR_TOKEN_ID")),
    perTradeLimit: input.perTradeLimit,
    dailyCap: input.dailyCap,
  });
}
