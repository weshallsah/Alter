import { readDemoTokens } from "./routes/demo-tokens.js";
import {
  assertBaseSepolia,
  BASE_SEPOLIA_CHAIN_ID,
  getPool,
  getToken,
  getTransactionResult,
  getVaultAllowlist,
  isTokenAllowed,
  publicClient,
  quoteEthToToken,
  quoteTokenToEth,
  readWallet,
  type Address,
  type TokenInfo,
  type TxResult,
  type VaultEventStore,
  type VaultExpectation,
  type VerifiedVault,
  type WalletState,
  verifyVaultDeployment,
  findOwnerVault,
} from "@alter/chain";
import { normalizeTokenId, type ListedToken } from "@alter/core";
import { createDbVaultEventStore, schema, type Db } from "@alter/db";
import { eq } from "drizzle-orm";
import { HttpError, type AppDeps } from "./deps.js";
import { toWei } from "./vaults.js";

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
  /** Checks on chain that a transaction deployed an Alter vault for an owner (see verifyVaultDeployment). Reads only. */
  verifyVault(expect: VaultExpectation): Promise<VerifiedVault>;
  /** The vault this owner already deployed, found on chain (no database); null when none. */
  findOwnerVault(expect: Omit<VaultExpectation, "vaultAddress" | "txHash">): Promise<VerifiedVault | null>;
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

/** TEST_STOCKS: a JSON array of {tokenId, symbol, name}. When unset, the tokens in docs/base/deployed.json; empty when neither exists. */
export function listedTokensFromEnv(env: NodeJS.ProcessEnv = process.env): ListedToken[] {
  if (!env.TEST_STOCKS) return readDemoTokens().map((d) => ({ tokenId: d.address, symbol: d.symbol, name: d.name }));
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

/** Public values the owner's browser needs to build the vault deploy transaction. Never a key. */
export interface VaultDeployConfig {
  chainId: number;
  agent: Address;
  router: Address;
  weth: Address;
  /** Default limits, in wei as decimal strings. VAULT_DEFAULT_PER_TRADE_ETH / VAULT_DEFAULT_DAILY_CAP_ETH override. */
  perTradeLimit: string;
  dailyCap: string;
}

export const DEFAULT_PER_TRADE_ETH = 0.0002;
export const DEFAULT_DAILY_CAP_ETH = 0.002;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ethFrom = (raw: string | undefined, fallback: number) => {
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The vault deploy config from the env (AGENT_ADDRESS, V2_ROUTER, WETH). 503 when one is missing or is not an address, or BASE_CHAIN_ID is not 84532. */
export function vaultDeployConfig(env: NodeJS.ProcessEnv = process.env): VaultDeployConfig {
  try {
    assertBaseSepolia(env);
  } catch (err) {
    throw new HttpError(503, (err as Error).message);
  }
  const bad = ["AGENT_ADDRESS", "V2_ROUTER", "WETH"].filter((n) => !env[n] || !ADDRESS.test(env[n]!));
  if (bad.length) throw new HttpError(503, `Vaults need ${bad.join(", ")} (an address each) set on the server.`);
  const perTrade = ethFrom(env.VAULT_DEFAULT_PER_TRADE_ETH, DEFAULT_PER_TRADE_ETH);
  const daily = Math.max(perTrade, ethFrom(env.VAULT_DEFAULT_DAILY_CAP_ETH, DEFAULT_DAILY_CAP_ETH));
  return {
    chainId: BASE_SEPOLIA_CHAIN_ID,
    agent: env.AGENT_ADDRESS!.toLowerCase() as Address,
    router: env.V2_ROUTER!.toLowerCase() as Address,
    weth: env.WETH!.toLowerCase() as Address,
    perTradeLimit: toWei(perTrade).toString(),
    dailyCap: toWei(daily).toString(),
  };
}

/** Boot-time notes for the operator. Names env vars, never values. The api never deploys vaults and never needs OWNER_KEY or DEPLOYER_KEY. */
export function vaultEnvWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  const warnings: string[] = [];
  try {
    vaultDeployConfig(env);
  } catch (err) {
    warnings.push(`Vault registration is off: ${(err as Error).message}`);
  }
  const keys = ["OWNER_KEY", "DEPLOYER_KEY", "AGENT_KEY"].filter((n) => env[n]);
  if (keys.length) warnings.push(`${keys.join(", ")} is set on the api. The api never signs or sends transactions; remove it from this service.`);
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
  verifyVault: (expect) => verifyVaultDeployment(expect),
  findOwnerVault: (expect) => findOwnerVault(expect),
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
