import { createHash } from "node:crypto";
import { makeWalletClient, signMessageAsWallet, VAULT_BYTECODE, verifyVaultDeployment, type Address, type ChainClient, type WalletState } from "@alter/chain";
import type { ListedToken, PricePoint, Trade } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { ChainOps, TxDetails } from "../chain.js";
import type { AppDeps, HistoryResult } from "../deps.js";
import { DEFAULT_LIMITS } from "../rate-limit.js";

/** Limits high enough that only tests about rate limits ever reach them. */
export const RELAXED = Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((n) => [n, { max: 10_000, windowMs: 60_000 }]));

export const SECRET = "test-session-secret-0123456789abcdef";

/** A lowercase token address from a small number, for tests that need several. */
export const tokenAddr = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;
/** A fake transaction hash from a small number. */
export const txHash = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;
export const TOKEN = tokenAddr(0xa11ce);
export const ETH = 10n ** 18n;
const txHashOf = (n: number): `0x${string}` => txHash(n) as `0x${string}`;

/** A wallet with a local private key; its lowercase address is the account ID. */
export interface TestAccount {
  accountId: Address;
  key: `0x${string}`;
}

/** The same label always gives the same key, so tests can name their accounts. */
export function testAccount(label: string): TestAccount {
  const key = `0x${createHash("sha256").update(`alter-test-${label}`).digest("hex")}` as const;
  const accountId = makeWalletClient(key).account!.address.toLowerCase() as Address;
  return { accountId, key };
}

interface FakeVault {
  contractId: string;
  address: Address;
  owner: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
  allowed: Set<string>;
  agent: Address;
  /** ETH held, in wei. */
  balance: bigint;
  /** Tokens held, by token address, in their smallest unit. */
  tokens: Map<string, bigint>;
}

export const FAKE_AGENT = "0x00000000000000000000000000000000000000aa" as Address;
export const FAKE_ROUTER = "0x0000000000000000000000000000000000000001" as Address;
export const FAKE_WETH = "0x0000000000000000000000000000000000000002" as Address;

/** A vault the owner's wallet deployed, as the fake node reports it. */
export interface FakeDeploy {
  contractId: string;
  address: Address;
  txHash: `0x${string}`;
  blockNumber: bigint;
}

const SELECTOR = { ownerSwap: "55635d16", ownerSell: "7ecd03fa" } as const;
const word = (v: string | bigint) => (typeof v === "bigint" ? v.toString(16) : v.replace(/^0x/, "")).padStart(64, "0");
/** The calldata of ownerSwap / ownerSell(token, amountIn, minOut). */
export const ownerCallData = (fn: keyof typeof SELECTOR, token: string, amountIn: bigint, minOut: bigint): `0x${string}` =>
  `0x${SELECTOR[fn]}${word(token)}${word(amountIn)}${word(minOut)}`;

/** An in-memory Base Sepolia: vaults the tests can change as if the browser had signed. */
export function fakeChain() {
  const vaults = new Map<string, FakeVault>();
  const deploys: { owner: Address; perTradeLimit: bigint; dailyCap: bigint }[] = [];
  /** Transactions the fake node knows, by hash. */
  const transactions = new Map<string, TxDetails>();
  let next = 0x9000;
  /** How the next deploy ends: "reverted" (the deploy transaction failed). */
  let failNext: "reverted" | null = null;
  /** Receipts of the deploys the fake owners sent, by hash. */
  const receipts = new Map<string, { status: "success" | "reverted"; contractAddress: Address; blockNumber: bigint }>();
  let chainId = 84532;
  /** Symbols by token address; any token not named here is "tAAPL". */
  const symbols = new Map<string, string>();
  /** Token addresses with no ETH pool. */
  const noPool = new Set<string>();
  /** The tokens Alter lists by name (TEST_STOCKS). */
  const listed: ListedToken[] = [];
  const vault = (address: string) => {
    const v = vaults.get(address.toLowerCase());
    if (!v) throw new Error(`no fake vault at ${address}`);
    return v;
  };
  /** The owner's wallet deploys a vault (the browser does this on Base Sepolia); the fake node records it. */
  function deployVault(input: { owner: Address; perTradeLimit: bigint; dailyCap: bigint }, opts: { agent?: Address } = {}): FakeDeploy {
    deploys.push(input);
    const failure = failNext;
    failNext = null;
    const address = tokenAddr(next++) as Address;
    const txHash = txHashOf(next++);
    vaults.set(address, { contractId: address, address, owner: input.owner, perTradeLimit: input.perTradeLimit, dailyCap: input.dailyCap, allowed: new Set(), agent: opts.agent ?? FAKE_AGENT, balance: 3n * ETH / 2n, tokens: new Map() });
    receipts.set(txHash, { status: failure === "reverted" ? "reverted" : "success", contractAddress: address, blockNumber: 1n });
    return { contractId: address, address, txHash, blockNumber: 1n };
  }
  /** The slice of a viem client verifyVaultDeployment reads, backed by the fake node. */
  const client = {
    getChainId: async () => chainId,
    getTransactionReceipt: async ({ hash }: { hash: string }) => {
      const r = receipts.get(hash);
      if (!r) throw Object.assign(new Error("Transaction receipt could not be found"), { name: "TransactionReceiptNotFoundError" });
      return r;
    },
    getTransaction: async () => ({ input: `${VAULT_BYTECODE}00` }),
    getCode: async ({ address }: { address: string }) => (vaults.has(address.toLowerCase()) ? "0x6080" : "0x"),
    readContract: async ({ address, functionName }: { address: string; functionName: string }) => {
      const v = vault(address);
      return ({ owner: v.owner, agent: v.agent, router: FAKE_ROUTER, weth: FAKE_WETH } as Record<string, Address>)[functionName];
    },
  } as unknown as ChainClient;
  const ops: Partial<ChainOps> = {
    async verifyVault(expect) {
      return verifyVaultDeployment(expect, client);
    },
    // Nothing is found on chain unless a test replaces this.
    async findOwnerVault() {
      return null;
    },
    async readWallet(address): Promise<WalletState> {
      const v = vault(address);
      return {
        address: v.address,
        contractId: v.contractId,
        owner: v.owner,
        agent: v.agent,
        paused: false,
        perTradeLimit: v.perTradeLimit,
        dailyCap: v.dailyCap,
        spentToday: 0n,
        balance: v.balance,
        tokens: [...v.tokens].map(([tokenId, balance]) => ({ tokenId, balance })),
      };
    },
    async isTokenAllowed(address, token) {
      return vault(address).allowed.has(token.toLowerCase());
    },
    async getToken(tokenId) {
      return { tokenId, address: tokenId as Address, symbol: symbols.get(tokenId) ?? "tAAPL", decimals: 6 };
    },
    accountBalance: async () => 5n * ETH,
    // 1 token (6 decimals) is 0.05 ETH, with no fee: 1 ETH buys 20 tokens.
    async quote(side, tokenId, amountIn) {
      if (noPool.has(tokenId)) throw new Error(`no pool for ${tokenId}`);
      return side === "buy" ? (amountIn * 20n * 1_000_000n) / ETH : (amountIn * ETH) / (20n * 1_000_000n);
    },
    // Every token has a pool unless a test says otherwise; the price itself is not used by these tests.
    priceEth: async (tokenId) => (noPool.has(tokenId) ? null : 0.05),
    async vaultAllowlist(address) {
      return [...vault(address).allowed];
    },
    listedTokens: async () => listed,
    async transaction(hash) {
      return transactions.get(hash) ?? null;
    },
    async transactionResult(hash) {
      const tx = transactions.get(hash);
      return tx?.status ? { txId: hash, status: tx.status } : null;
    },
  };
  return {
    ops,
    deploys,
    vaults,
    noPool,
    symbols,
    listed,
    deployVault,
    /** Which chain id the fake node answers with. */
    setChainId(id: number) {
      chainId = id;
    },
    failNextDeploy(kind: "reverted") {
      failNext = kind;
    },
    /** What the owner's wallet sending a transaction leaves on the node. */
    addTransaction(hash: string, tx: Partial<TxDetails> & Pick<TxDetails, "from" | "to" | "input">) {
      transactions.set(hash, { value: 0n, status: "success", ...tx });
    },
    /** What a browser-signed setTokenAllowed would do. */
    allow(address: string, tokenId: string, allowed = true) {
      const v = vault(address);
      if (allowed) v.allowed.add(tokenId.toLowerCase());
      else v.allowed.delete(tokenId.toLowerCase());
    },
    /** What a browser-signed setAgent would do. */
    setAgent(address: string, agent: Address) {
      vault(address).agent = agent;
    },
    setLimits(address: string, perTrade: bigint, daily: bigint) {
      Object.assign(vault(address), { perTradeLimit: perTrade, dailyCap: daily });
    },
  };
}

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const P0 = 0.00002;

/** `rounds` times: the price (ETH per token) drops 0.6%, the vault buys 0.002 ETH of the token ten seconds later, the price recovers. */
export function dipHistory(rounds: number): HistoryResult {
  const prices: PricePoint[] = [{ at: iso(T0 - 600_000), price: P0 }];
  const trades: Trade[] = [];
  for (let i = 0; i < rounds; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t), price: P0 * 0.994 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "ETH", tokenOut: TOKEN, amountIn: 0.002, amountOut: 100, txId: txHash(1000 + i) });
    prices.push({ at: iso(t + 10_000), price: P0 * 0.9941 });
    prices.push({ at: iso(t + 40_000), price: P0 });
  }
  return {
    source: "live",
    trades,
    pricesByToken: { [TOKEN]: prices },
    from: iso(T0 - 600_000),
    to: iso(T0 + rounds * 180_000),
    seededTxIds: trades.map((t) => t.txId),
  };
}

/** `dipHistory` plus a sale of half of each buy about 100 seconds later, after a +0.6% rise: a buy habit and a sell habit. */
export function buySellHistory(rounds: number): HistoryResult {
  const h = dipHistory(rounds);
  const prices = [...h.pricesByToken[TOKEN]!];
  const trades = [...h.trades];
  for (let i = 0; i < rounds; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t + 100_000), price: P0 * 1.006 });
    trades.push({ ts: iso(t + 110_000), tokenIn: TOKEN, tokenOut: "ETH", amountIn: 50, amountOut: 0.001006, txId: txHash(2000 + i) });
    prices.push({ at: iso(t + 120_000), price: P0 });
  }
  return { ...h, trades, pricesByToken: { [TOKEN]: prices }, seededTxIds: trades.map((t) => t.txId) };
}

export interface Harness {
  app: FastifyInstance;
  db: TestDatabase;
  chain: ReturnType<typeof fakeChain>;
  close(): Promise<void>;
}

export async function harness(_accounts: TestAccount[] = [], extra: Partial<AppDeps> = {}): Promise<Harness> {
  const db = await createTestDatabase();
  const chain = fakeChain();
  const app = buildApp({
    checkDb: db.ping,
    db: db.db,
    sessionSecret: SECRET,
    secureCookies: false,
    chain: chain.ops,
    sleep: async () => {},
    tokenSymbol: async () => "tAAPL",
    history: async () => dipHistory(8),
    proxySecret: "",
    ...extra,
    rateLimits: { ...RELAXED, ...extra.rateLimits },
  });
  return {
    app,
    db,
    chain,
    async close() {
      await app.close();
      await db.drop();
    },
  };
}

/** Sign in the way the browser does: nonce, personal_sign, verify. Returns the Cookie header. */
export async function signIn(app: FastifyInstance, account: TestAccount, signer: `0x${string}` = account.key, headers: Record<string, string> = {}): Promise<string> {
  const nonce = await app.inject({ method: "POST", url: "/auth/nonce", headers, payload: { accountId: account.accountId } });
  const { nonce: n, message } = nonce.json();
  const res = await app.inject({
    method: "POST",
    url: "/auth/verify",
    headers,
    payload: { accountId: account.accountId, nonce: n, signature: await signMessageAsWallet(signer, message) },
  });
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
  return String(res.headers["set-cookie"]).split(";")[0]!;
}

/** Insert a vault row directly, plus the matching fake on-chain vault (limits 0.002 ETH per trade, 0.01 ETH per day). */
export async function giveVault(h: Harness, account: TestAccount) {
  const deployed = h.chain.deployVault({ owner: account.accountId, perTradeLimit: 2_000_000_000_000_000n, dailyCap: 10_000_000_000_000_000n });
  h.chain.deploys.pop();
  const [row] = await h.db.db
    .insert(schema.vaults)
    .values({
      ownerAccountId: account.accountId,
      ownerEvm: account.accountId,
      contractId: deployed.contractId,
      address: deployed.address,
      deployTx: deployed.txHash,
    })
    .returning();
  return row!;
}
