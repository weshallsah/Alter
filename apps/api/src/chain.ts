import {
  deployVaultWithAgent,
  getAccount,
  getAccountIdentity,
  getPool,
  getToken,
  isTokenAllowed,
  readWallet,
  type AccountIdentity,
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
}

const DEPLOY_ENV = ["AGENT_ACCOUNT_ID", "AGENT_KEY", "SAUCERSWAP_ROUTER", "WHBAR_TOKEN_ID", "HEDERA_RPC_URL"];

export const liveChain: ChainOps = {
  accountIdentity: getAccountIdentity,
  async deployVault(input) {
    const missing = DEPLOY_ENV.filter((name) => !process.env[name]);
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
};

/** Looks each entry up on every call, so a test can swap one after the app is built. */
export const chainOf = (deps: AppDeps): ChainOps =>
  new Proxy(liveChain, { get: (live, name: keyof ChainOps) => deps.chain?.[name] ?? live[name] });
