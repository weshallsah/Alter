import { readFileSync } from "node:fs";
import {
  addressToId,
  identityFromMirror,
  idToAddress,
  mirrorTransactionId,
  MirrorError,
  scheduleSignProblem,
  signMessageAsWallet,
  type Address,
  type MirrorTransaction,
  type WalletState,
} from "@alter/chain";
import type { PricePoint, Trade } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { PrivateKey } from "@hashgraph/sdk";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { ChainOps } from "../chain.js";
import type { AppDeps, HistoryResult } from "../deps.js";
import { DEFAULT_LIMITS } from "../rate-limit.js";

/** Limits high enough that only tests about rate limits ever reach them. */
export const RELAXED = Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((n) => [n, { max: 10_000, windowMs: 60_000 }]));

export const SECRET = "test-session-secret-0123456789abcdef";
export const TOKEN = "0.0.1183558";

const mirrorFixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../../packages/chain/src/__fixtures__/${name}`, import.meta.url), "utf8"));

/** A testnet account with a local key, shaped like the recorded mirror node response for its key type. */
export interface TestAccount {
  accountId: string;
  key: PrivateKey;
  mirror: Record<string, unknown>;
}

export function testAccount(accountId: string, type: "ED25519" | "ECDSA" = "ED25519"): TestAccount {
  const key = type === "ED25519" ? PrivateKey.generateED25519() : PrivateKey.generateECDSA();
  const base = mirrorFixture(type === "ED25519" ? "account.ed25519.testnet.json" : "account.ecdsa.testnet.json");
  const evm = type === "ED25519" ? idToAddress(accountId) : `0x${key.publicKey.toEvmAddress()}`;
  return {
    accountId,
    key,
    mirror: {
      ...base,
      account: accountId,
      evm_address: evm,
      key: { _type: type === "ED25519" ? "ED25519" : "ECDSA_SECP256K1", key: key.publicKey.toStringRaw() },
    },
  };
}

interface FakeVault {
  contractId: string;
  address: Address;
  owner: Address;
  perTradeLimit: bigint;
  dailyCap: bigint;
  allowed: Set<string>;
  agent: Address;
  /** 2 can sell (what deployVault makes now); set 1 for a vault from before selling. */
  version: number;
  /** HBAR held, in tinybar. */
  balance: bigint;
  /** Tokens held, by token ID, in their smallest unit. */
  tokens: Map<string, bigint>;
}

export const FAKE_AGENT = "0x00000000000000000000000000000000000000aa" as Address;

/** An in-memory Hedera: accounts from mirror-shaped fixtures, vaults the tests can change as if the browser had signed. */
export function fakeChain(accounts: TestAccount[]) {
  const vaults = new Map<string, FakeVault>();
  const deploys: { owner: Address; perTradeLimit: bigint; dailyCap: bigint }[] = [];
  /** Transactions the fake mirror node knows, shaped like /api/v1/transactions/{id}. */
  const transactions: MirrorTransaction[] = [];
  let next = 9_000_000;
  /** How the next deploy fails after its receipt: "lag" (the mirror node does not show it yet) or "reverted". */
  let failNext: "lag" | "reverted" | null = null;
  /** Vault addresses the fake mirror node does not show yet. */
  const hidden = new Set<string>();
  /** Token IDs each account can take a transfer of, as `${accountId}|${tokenId}`. */
  const receivable = new Set<string>();
  /** Symbols by token ID; any token not named here is "SAUCE". */
  const symbols = new Map<string, string>();
  /** Token IDs with no SaucerSwap HBAR pool. */
  const noPool = new Set<string>();
  const vault = (address: string) => {
    const v = vaults.get(address.toLowerCase());
    if (!v) throw new Error(`no fake vault at ${address}`);
    return v;
  };
  const ops: Partial<ChainOps> = {
    async accountIdentity(accountId) {
      const a = accounts.find((x) => x.accountId === accountId);
      if (!a) throw new MirrorError(404, "mirror node GET account: HTTP 404");
      return identityFromMirror(a.mirror as never);
    },
    async deployVault(input) {
      deploys.push(input);
      const failure = failNext;
      failNext = null;
      if (failure === "reverted") throw new Error(`deploy transaction 0x${"ef".repeat(32)} failed`);
      const contractId = `0.0.${next++}`;
      const address = idToAddress(contractId);
      vaults.set(address, { contractId, address, owner: input.owner, perTradeLimit: input.perTradeLimit, dailyCap: input.dailyCap, allowed: new Set(), agent: FAKE_AGENT, version: 2, balance: 1_500_000_000n, tokens: new Map() });
      if (failure === "lag") throw new Error(`deployed ${address} but the mirror node does not show it yet`);
      return { contractId, address, txHash: `0x${"ab".repeat(32)}` };
    },
    async deployedContract(address) {
      const v = vaults.get(address.toLowerCase());
      return v && !hidden.has(v.address) ? { contractId: v.contractId, txHash: `0x${"ab".repeat(32)}` } : null;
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
    async vaultVersion(address) {
      return vault(address).version;
    },
    async getToken(tokenId) {
      return { tokenId, address: idToAddress(tokenId), symbol: symbols.get(tokenId) ?? "SAUCE", decimals: 6 };
    },
    accountBalance: async () => 1e9,
    // 1 token (6 decimals) is 0.05 HBAR, with no fee: 1 HBAR buys 20 tokens.
    async quote(side, tokenId, amountIn) {
      if (noPool.has(tokenId)) throw new Error(`no pool for ${tokenId}`);
      return side === "buy" ? (amountIn * 20n * 1_000_000n) / 100_000_000n : (amountIn * 100_000_000n) / (20n * 1_000_000n);
    },
    // Every token has a pool unless a test says otherwise; the price itself is not used by these tests.
    priceHbar: async (tokenId) => (noPool.has(tokenId) ? null : 0.05),
    async vaultAllowlist(address) {
      return [...vault(address).allowed].map((a) => addressToId(a) ?? a);
    },
    async scheduleSignProblem(txId, scheduleId, ownerId) {
      return scheduleSignProblem(transactions.filter((t) => t.transaction_id === mirrorTransactionId(txId)), txId, scheduleId, ownerId);
    },
    async canReceiveToken(accountId, tokenId) {
      return receivable.has(`${accountId}|${tokenId}`);
    },
    async lookupAccount(idOrAddress) {
      const key = idOrAddress.toLowerCase();
      const a = accounts.find((x) => x.accountId === key || String(x.mirror.evm_address).toLowerCase() === key);
      return a ? { accountId: a.accountId, evmAddress: String(a.mirror.evm_address).toLowerCase() as Address } : null;
    },
  };
  return {
    ops,
    deploys,
    vaults,
    hidden,
    receivable,
    noPool,
    symbols,
    failNextDeploy(kind: "lag" | "reverted") {
      failNext = kind;
    },
    /** What a wallet's ScheduleSign would leave on the mirror node. */
    signSchedule(txId: string, scheduleId: string, result = "SUCCESS") {
      transactions.push({ name: "SCHEDULESIGN", result, entity_id: scheduleId, transaction_id: mirrorTransactionId(txId)!, scheduled: false });
    },
    /** What a browser-signed setTokenAllowed would do. */
    allow(address: string, tokenId: string, allowed = true) {
      const v = vault(address);
      if (allowed) v.allowed.add(idToAddress(tokenId));
      else v.allowed.delete(idToAddress(tokenId));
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

/** `rounds` times: the price drops 0.6%, the account buys 2 HBAR ten seconds later, the price recovers. */
export function dipHistory(rounds: number): HistoryResult {
  const prices: PricePoint[] = [{ at: iso(T0 - 600_000), price: 0.02 }];
  const trades: Trade[] = [];
  for (let i = 0; i < rounds; i++) {
    const t = T0 + i * 180_000;
    prices.push({ at: iso(t), price: 0.02 * 0.994 });
    trades.push({ ts: iso(t + 10_000), tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 2, amountOut: 100, txId: `0.0.5@${1000 + i}.000000001` });
    prices.push({ at: iso(t + 10_000), price: 0.02 * 0.9941 });
    prices.push({ at: iso(t + 40_000), price: 0.02 });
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
    prices.push({ at: iso(t + 100_000), price: 0.02 * 1.006 });
    trades.push({ ts: iso(t + 110_000), tokenIn: TOKEN, tokenOut: "HBAR", amountIn: 50, amountOut: 1.006, txId: `0.0.5@${2000 + i}.000000001` });
    prices.push({ at: iso(t + 120_000), price: 0.02 });
  }
  return { ...h, trades, pricesByToken: { [TOKEN]: prices }, seededTxIds: trades.map((t) => t.txId) };
}

export interface Harness {
  app: FastifyInstance;
  db: TestDatabase;
  chain: ReturnType<typeof fakeChain>;
  close(): Promise<void>;
}

export async function harness(accounts: TestAccount[], extra: Partial<AppDeps> = {}): Promise<Harness> {
  const db = await createTestDatabase();
  const chain = fakeChain(accounts);
  const app = buildApp({
    checkDb: db.ping,
    db: db.db,
    sessionSecret: SECRET,
    secureCookies: false,
    chain: chain.ops,
    sleep: async () => {},
    tokenSymbol: async () => "SAUCE",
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

/** Sign in the way the browser does: nonce, hedera_signMessage, verify. Returns the Cookie header. */
export async function signIn(app: FastifyInstance, account: TestAccount, signer: PrivateKey = account.key, headers: Record<string, string> = {}): Promise<string> {
  const nonce = await app.inject({ method: "POST", url: "/auth/nonce", headers, payload: { accountId: account.accountId } });
  const { nonce: n, message } = nonce.json();
  const res = await app.inject({
    method: "POST",
    url: "/auth/verify",
    headers,
    payload: { accountId: account.accountId, nonce: n, signatureMap: signMessageAsWallet(signer, message) },
  });
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
  return String(res.headers["set-cookie"]).split(";")[0]!;
}

/** Insert a vault row directly, plus the matching fake on-chain vault. */
export async function giveVault(h: Harness, account: TestAccount) {
  const deployed = await h.chain.ops.deployVault!({ owner: account.mirror.evm_address as Address, perTradeLimit: 200_000_000n, dailyCap: 1_000_000_000n });
  h.chain.deploys.pop();
  const [row] = await h.db.db
    .insert(schema.vaults)
    .values({
      ownerAccountId: account.accountId,
      ownerEvm: account.mirror.evm_address as string,
      contractId: deployed.contractId,
      address: deployed.address,
      deployTx: deployed.txHash,
    })
    .returning();
  return row!;
}
