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

/**
 * Deploy an AlterVault for `owner`, paid and sent by the agent account. Reads
 * AGENT_ACCOUNT_ID, AGENT_KEY (ECDSA), SAUCERSWAP_ROUTER, WHBAR_TOKEN_ID and HEDERA_RPC_URL.
 */
export async function deployVaultWithAgent(input: VaultDeployInput, env: NodeJS.ProcessEnv = process.env): Promise<VaultDeployed> {
  const need = (name: string) => env[name] || requireEnv(name);
  const agent = (await getAccount(need("AGENT_ACCOUNT_ID"))).evm_address;
  return deployWallet(need("AGENT_KEY"), {
    bytecode: VAULT_BYTECODE,
    owner: input.owner,
    agent,
    router: need("SAUCERSWAP_ROUTER") as Address,
    whbar: idToAddress(need("WHBAR_TOKEN_ID")),
    perTradeLimit: input.perTradeLimit,
    dailyCap: input.dailyCap,
  });
}
