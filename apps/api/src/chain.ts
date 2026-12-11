import {
  deployVaultWithAgent,
  getPool,
  getToken,
  getTransactionResult,
  getVaultAllowlist,
  isTokenAllowed,
  missingDeployEnv,
  publicClient,
  quoteEthToToken,
  quoteTokenToEth,
  readWallet,
  type Address,
  type TokenInfo,
  type TxResult,
  type VaultEventStore,
  type VaultDeployInput,
  type VaultDeployed,
  type WalletState,
} from "@alter/chain";
import { normalizeTokenId, type ListedToken } from "@alter/core";
import { createDbVaultEventStore, schema, type Db } from "@alter/db";
import { eq } from "drizzle-orm";
import { HttpError, type AppDeps } from "./deps.js";

/** A transaction as the node shows it: who sent it, to what, with which call data, and how it ended (null while no receipt). */
export interface TxDetails {
  from: Address;
  to: Address | null;
  input: `0x${string}`;
  value: bigint;
  status: "success" | "reverted" | null;
}

/** Everything the api reads from or sends to Base Sepolia. Tests replace entries with fakes. */
export interface ChainOps {
  deployVault(input: VaultDeployInput): Promise<VaultDeployed>;
  readWallet(address: Address): Promise<WalletState>;
  isTokenAllowed(vault: Address, token: Address): Promise<boolean>;
  getToken(tokenId: string): Promise<TokenInfo>;
  /** ETH balance of an address, in wei. */
  accountBalance(address: string): Promise<bigint>;
  /** ETH per whole token from the Uniswap V2 pool, or null when there is no pool. */
  priceEth(tokenId: string): Promise<number | null>;
  /** Token addresses the vault allows now, rebuilt from its TokenAllowedSet events. */
  vaultAllowlist(vault: Address): Promise<string[]>;
  /** The tokens Alter offers by name: the test stocks in the TEST_STOCKS env. */
  listedTokens(): Promise<ListedToken[]>;
  /** The transaction as the node shows it, or null when the node does not know it. */
  transaction(hash: string): Promise<TxDetails | null>;
  /** How a transaction ended, from its receipt; null when there is no receipt yet. */
  transactionResult(hash: string): Promise<TxResult | null>;
  /**
   * Uniswap V2 router quote, fee and price impact included. "buy": token units out for `amountIn` wei.
   * "sell": wei out for `amountIn` of the token's smallest unit.
   */
  quote(side: "buy" | "sell", tokenId: string, amountIn: bigint): Promise<bigint>;
}

/** TEST_STOCKS: a JSON array of {tokenId, symbol, name}. Empty (no tokens listed) when unset or unreadable. */
export function listedTokensFromEnv(env: NodeJS.ProcessEnv = process.env): ListedToken[] {
  if (!env.TEST_STOCKS) return [];
  try {
    const raw = JSON.parse(env.TEST_STOCKS) as unknown;
    if (!Array.isArray(raw)) return [];
    const out: ListedToken[] = [];
    for (const t of raw as Record<string, unknown>[]) {
      const id = typeof t?.tokenId === "string" ? normalizeTokenId(t.tokenId) : "";
      if (!/^0x[0-9a-f]{40}$/.test(id) || typeof t.symbol !== "string") continue;
      out.push({ tokenId: id, symbol: t.symbol, name: typeof t.name === "string" ? t.name : t.symbol });
    }
    return out;
  } catch {
    return [];
  }
}

const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === "production";

/** The env a vault deploy reads. In production it never holds AGENT_KEY, so the api cannot fall back to the agent's key. */
export function deployEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!isProduction(env)) return env;
  const { AGENT_KEY: _agentKey, ...rest } = env;
  return rest;
}

/** Env names a vault deploy from the api still needs. Production needs DEPLOYER_KEY; development may use AGENT_KEY. */
export function missingApiDeployEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing = missingDeployEnv(deployEnv(env));
  if (!isProduction(env)) return missing;
  const deployer = ["DEPLOYER_KEY"].filter((name) => !env[name]);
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

const stores = new WeakMap<Db, VaultEventStore>();

/**
 * How a vault's logs are read: through the database event store (built once per database handle), starting at the
 * vault's deploy block, so each read scans only blocks added since the last scan. `store` is for tests.
 */
export function vaultScanOptions(db: Db | undefined, store?: VaultEventStore): (vault: Address) => Promise<{ store?: VaultEventStore; fromBlock?: bigint }> {
  if (!db) return async () => ({});
  const s = store ?? stores.get(db) ?? createDbVaultEventStore(db) as unknown as VaultEventStore;
  if (!store) stores.set(db, s);
  return async (vault) => {
    const [row] = await db.select({ deployBlock: schema.vaults.deployBlock }).from(schema.vaults).where(eq(schema.vaults.address, vault.toLowerCase()));
    return { store: s, ...(row?.deployBlock != null ? { fromBlock: row.deployBlock } : {}) };
  };
}

export const liveChainFor = (db?: Db, store?: VaultEventStore): ChainOps => {
  const scan = vaultScanOptions(db, store);
  return {
    ...liveChain,
    readWallet: async (address) => readWallet(address, await scan(address)),
    vaultAllowlist: async (vault) => getVaultAllowlist(vault, await scan(vault)),
  };
};

export const liveChain: ChainOps = {
  async deployVault(input) {
    const missing = missingApiDeployEnv();
    if (missing.length) throw new HttpError(503, `Vault deploys need ${missing.join(", ")} on the server.`);
    return deployVaultWithAgent(input, deployEnv());
  },
  readWallet: (address) => readWallet(address),
  isTokenAllowed: (vault, token) => isTokenAllowed(vault, token),
  getToken: (tokenId) => getToken(tokenId),
  async quote(side, tokenId, amountIn) {
    const token = await getToken(tokenId);
    return side === "buy" ? quoteEthToToken(amountIn, token.address) : quoteTokenToEth(amountIn, token.address);
  },
  accountBalance: (address) => publicClient().getBalance({ address: address as Address }),
  priceEth: (tokenId) =>
    getPool(tokenId)
      .then((p) => p.priceEth)
      .catch(() => null),
  vaultAllowlist: (vault) => getVaultAllowlist(vault),
  listedTokens: async () => listedTokensFromEnv(),
  async transaction(hash) {
    const client = publicClient();
    const h = hash as `0x${string}`;
    const tx = await client.getTransaction({ hash: h }).catch((err: unknown) => {
      if (err instanceof Error && err.name === "TransactionNotFoundError") return null;
      throw err;
    });
    if (!tx) return null;
    const result = await getTransactionResult(hash, client);
    return { from: tx.from.toLowerCase() as Address, to: (tx.to?.toLowerCase() as Address | undefined) ?? null, input: tx.input, value: tx.value, status: result?.status ?? null };
  },
  transactionResult: (hash) => getTransactionResult(hash),
};

const liveByDeps = new WeakMap<AppDeps, ChainOps>();

/** Looks each entry up on every call, so a test can swap one after the app is built. Live reads use the database event store. */
export const chainOf = (deps: AppDeps): ChainOps => {
  let live = liveByDeps.get(deps);
  if (!live) {
    live = liveChainFor(deps.db);
    liveByDeps.set(deps, live);
  }
  const base = live;
  return new Proxy(base, { get: (l, name: keyof ChainOps) => deps.chain?.[name] ?? l[name] });
};
