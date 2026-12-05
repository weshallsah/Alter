import {
  deployVaultWithAgent,
  getAccount,
  getAccountIdentity,
  getPool,
  getToken,
  getVaultAllowlist,
  isTokenAllowed,
  mirrorGet,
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
  /** Messages on an HCS topic so far (the newest message's sequence number), 0 when it has none. */
  topicMessageCount(topicId: string): Promise<number>;
}

export const liveChain: ChainOps = {
  accountIdentity: getAccountIdentity,
  async deployVault(input) {
    const missing = missingDeployEnv();
    if (missing.length) throw new HttpError(503, `Vault deploys need ${missing.join(", ")} on the server.`);
    return deployVaultWithAgent(input);
  },
  readWallet,
  isTokenAllowed,
  getToken: (tokenId) => getToken(tokenId),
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
  topicMessageCount: async (topicId) =>
    (await mirrorGet<{ messages: { sequence_number: number }[] }>(`/api/v1/topics/${topicId}/messages?order=desc&limit=1`)).messages[0]
      ?.sequence_number ?? 0,
};

/** Looks each entry up on every call, so a test can swap one after the app is built. */
export const chainOf = (deps: AppDeps): ChainOps =>
  new Proxy(liveChain, { get: (live, name: keyof ChainOps) => deps.chain?.[name] ?? live[name] });
