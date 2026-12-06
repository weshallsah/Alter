import {
  deployVaultWithAgent,
  getAccount,
  getAccountIdentity,
  getPool,
  canReceiveToken,
  getToken,
  getVaultAllowlist,
  isTokenAllowed,
  MirrorError,
  vaultVersion,
  mirrorGet,
  quoteHbarToToken,
  quoteTokenToHbar,
  missingDeployEnv,
  readWallet,
  verifyScheduleSign,
  type AccountIdentity,
  type ScheduleSignProblem,
  type Address,
  type TokenInfo,
  type VaultDeployInput,
  type VaultDeployed,
  type WalletState,
} from "@alter/chain";
import { HttpError, type AppDeps } from "./deps.js";

/** Everything the api reads from or sends to Hedera. Tests replace entries with recorded fixtures. */
export interface ChainOps {
  accountIdentity(accountId: string): Promise<AccountIdentity>;
  deployVault(input: VaultDeployInput): Promise<VaultDeployed>;
  readWallet(address: Address): Promise<WalletState>;
  isTokenAllowed(vault: Address, token: Address): Promise<boolean>;
  /** 2 for a vault that can sell, 1 for one that only buys. */
  vaultVersion(vault: Address): Promise<number>;
  getToken(tokenId: string): Promise<TokenInfo>;
  /** HBAR balance of an account, in tinybar. */
  accountBalance(accountId: string): Promise<number>;
  /** HBAR per whole token from the SaucerSwap pool, or null when there is no pool. */
  priceHbar(tokenId: string): Promise<number | null>;
  /** Token IDs the vault allows now, rebuilt from its TokenAllowedSet events. */
  vaultAllowlist(vault: Address): Promise<string[]>;
  /** An account (0.0.x or EVM address) as the mirror node knows it, or null when it does not. */
  lookupAccount(idOrAddress: string): Promise<{ accountId: string; evmAddress: Address } | null>;
  /** Null when `txId` is `ownerId`'s successful ScheduleSign of `scheduleId` on the mirror node, else what is wrong. */
  scheduleSignProblem(txId: string, scheduleId: string, ownerId: string): Promise<ScheduleSignProblem | null>;
  /** The contract at an EVM address with the transaction that created it, or null while the mirror node does not show both. */
  deployedContract(address: Address): Promise<{ contractId: string; txHash: string } | null>;
  /** Whether the account can take a transfer of the token: associated, or associating on its own. */
  canReceiveToken(accountId: string, tokenId: string): Promise<boolean>;
  /** Messages on an HCS topic so far (the newest message's sequence number), 0 when it has none. */
  topicMessageCount(topicId: string): Promise<number>;
  /**
   * SaucerSwap router quote, fee and price impact included. "buy": token units out for `amountIn` tinybar.
   * "sell": tinybar out for `amountIn` of the token's smallest unit.
   */
  quote(side: "buy" | "sell", tokenId: string, amountIn: bigint): Promise<bigint>;
}

const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === "production";

/** The env a vault deploy reads. In production it never holds AGENT_KEY, so the api cannot fall back to the agent's key. */
export function deployEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!isProduction(env)) return env;
  const { AGENT_KEY: _agentKey, ...rest } = env;
  return rest;
}

/** Env names a vault deploy from the api still needs. Production needs DEPLOYER_ACCOUNT_ID and DEPLOYER_KEY; development may use AGENT_KEY. */
export function missingApiDeployEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing = missingDeployEnv(deployEnv(env));
  if (!isProduction(env)) return missing;
  const deployer = ["DEPLOYER_ACCOUNT_ID", "DEPLOYER_KEY"].filter((name) => !env[name]);
  return [...missing.filter((name) => name !== "AGENT_KEY" && !deployer.includes(name)), ...deployer];
}

/** Boot-time notes for the operator about the deploy keys. Never prints a value. */
export function deployEnvWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!isProduction(env)) return [];
  const warnings: string[] = [];
  const missing = missingApiDeployEnv(env);
  if (missing.length) warnings.push(`Vault deploys are off until ${missing.join(", ")} are set on the api.`);
  if (env.AGENT_KEY) warnings.push("AGENT_KEY is set on the api. The api never uses it in production; remove it from this service.");
  return warnings;
}

export const liveChain: ChainOps = {
  accountIdentity: getAccountIdentity,
  async deployVault(input) {
    const missing = missingApiDeployEnv();
    if (missing.length) throw new HttpError(503, `Vault deploys need ${missing.join(", ")} on the server.`);
    return deployVaultWithAgent(input, deployEnv());
  },
  readWallet,
  isTokenAllowed,
  vaultVersion,
  getToken: (tokenId) => getToken(tokenId),
  async quote(side, tokenId, amountIn) {
    const token = await getToken(tokenId);
    return side === "buy" ? quoteHbarToToken(amountIn, token.address) : quoteTokenToHbar(amountIn, token.address);
  },
  accountBalance: async (accountId) => (await getAccount(accountId)).balance.balance,
  priceHbar: (tokenId) =>
    getPool(tokenId)
      .then((p) => p.priceHbar)
      .catch(() => null),
  vaultAllowlist: getVaultAllowlist,
  lookupAccount: (idOrAddress) =>
    getAccount(idOrAddress)
      .then((a) => ({ accountId: a.account, evmAddress: a.evm_address.toLowerCase() as Address }))
      .catch(() => null),
  scheduleSignProblem: verifyScheduleSign,
  canReceiveToken,
  async deployedContract(address) {
    try {
      const { contract_id } = await mirrorGet<{ contract_id: string }>(`/api/v1/contracts/${address}`);
      const { results } = await mirrorGet<{ results: { hash: string; created_contract_ids?: string[] }[] }>(
        `/api/v1/contracts/${address}/results?order=asc&limit=1`,
      );
      const created = results[0];
      return created?.created_contract_ids?.includes(contract_id) ? { contractId: contract_id, txHash: created.hash } : null;
    } catch (err) {
      if (err instanceof MirrorError && err.status === 404) return null;
      throw err;
    }
  },
  topicMessageCount: async (topicId) =>
    (await mirrorGet<{ messages: { sequence_number: number }[] }>(`/api/v1/topics/${topicId}/messages?order=desc&limit=1`)).messages[0]
      ?.sequence_number ?? 0,
};

/** Looks each entry up on every call, so a test can swap one after the app is built. */
export const chainOf = (deps: AppDeps): ChainOps =>
  new Proxy(liveChain, { get: (live, name: keyof ChainOps) => deps.chain?.[name] ?? live[name] });
