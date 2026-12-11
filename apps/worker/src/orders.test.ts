import type { Address, PoolState, WalletState } from "@alter/chain";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentDeps, AgentWalletClient, ChainOps } from "./agent.js";
import { ORDER_MAX_WAIT_MS, ORDER_NOT_FOUND_AFTER_MS, ORDER_UNSENT_AFTER_MS, runOrders, toUnits } from "./orders.js";

const SAUCE = "0x00000000000000000000000000000000000000a1";
const OWNER = "0x00000000000000000000000000000000000000d1";
const VAULT = "0x00000000000000000000000000000000000a0001" as Address;
const ETH = 10n ** 18n;
const hash = (n: number) => `0x${String(n).padStart(64, "0")}`;
const { chatOrders, vaults } = schema;

const walletOf = (over: Partial<WalletState> = {}): WalletState => ({
  address: VAULT,
  contractId: VAULT,
  owner: VAULT,
  agent: VAULT,
  paused: false,
  perTradeLimit: ETH / 500n, // 0.002 ETH
  dailyCap: ETH / 100n, // 0.01 ETH
  spentToday: 0n,
  balance: ETH / 10n, // 0.1 ETH
  tokens: [{ tokenId: SAUCE, balance: 500n * ETH }],
  ...over,
});

const pool: PoolState = {
  token: { tokenId: SAUCE, address: SAUCE as Address, symbol: "SAUCE", decimals: 18 },
  pair: "0x00000000000000000000000000000000000ffff1",
  reserveEth: 1n,
  reserveToken: 1n,
  priceEth: 0.00002,
};

function fake(over: Partial<ChainOps> = {}, wallet: WalletState = walletOf()) {
  const sent: { fn: "swap" | "sell"; amountIn: bigint; minOut: bigint }[] = [];
  const ops = {
    readWallet: async () => wallet,
    getPool: async () => pool,
    // 1 ETH -> 50000 SAUCE; 1 SAUCE -> 0.00002 ETH.
    quoteEthToToken: async (wei: bigint) => wei * 50_000n,
    quoteTokenToEth: async (units: bigint) => units / 50_000n,
    swap: async (_c: AgentWalletClient, _w: Address, [, amountIn, minOut]: [Address, bigint, bigint]) => {
      sent.push({ fn: "swap", amountIn, minOut });
      return { ok: true, txId: hash(1), status: "success" };
    },
    sell: async (_c: AgentWalletClient, _w: Address, [, amountIn, minOut]: [Address, bigint, bigint]) => {
      sent.push({ fn: "sell", amountIn, minOut });
      return { ok: true, txId: hash(2), status: "success" };
    },
    vaultVersion: async () => 2,
    getTransactionResult: async () => null,
    ...over,
  } as unknown as ChainOps;
  return { ops, sent };
}

describe("chat orders: the agent sends a trade the owner confirmed", () => {
  let db: TestDatabase;
  let logs: string[];
  beforeEach(async () => {
    db = await createTestDatabase();
    logs = [];
    await db.db.insert(vaults).values({ ownerAccountId: OWNER, ownerEvm: OWNER, contractId: VAULT, address: VAULT, deployTx: hash(9) });
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (): AgentDeps => ({
    db: db.db,
    walletClient: {} as AgentWalletClient,
    config: { agentId: "0x00000000000000000000000000000000000000ee", agentKey: "k" },
    log: (m) => logs.push(m),
  });
  const order = async (over: Partial<typeof chatOrders.$inferInsert> = {}) =>
    (await db.db.insert(chatOrders).values({ ownerAccountId: OWNER, side: "buy", tokenId: SAUCE, tokenSymbol: "SAUCE", amount: "0.0015", ...over }).returning())[0]!;
  const read = async (id: string) => (await db.db.select().from(chatOrders).where(eq(chatOrders.id, id)))[0]!;

  it("reads amounts without floating point", () => {
    expect(toUnits("0.0015", 18)).toBe(1_500_000_000_000_000n);
    expect(toUnits("1.5", 6)).toBe(1_500_000n);
    expect(toUnits("0.0000000000000000001", 18)).toBeNull();
    expect(toUnits("abc", 18)).toBeNull();
  });

  it("buys with the agent key: the minimum is the quote less 1% slippage", async () => {
    const o = await order();
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    const quoted = 1_500_000_000_000_000n * 50_000n;
    expect(sent).toEqual([{ fn: "swap", amountIn: 1_500_000_000_000_000n, minOut: (quoted * 9900n) / 10_000n }]);
    expect(await read(o.id)).toMatchObject({ status: "done", txId: hash(1), txStatus: "success", error: null });
    // A second pass sends nothing more.
    await runOrders(deps(), ops, new Date());
    expect(sent).toHaveLength(1);
  });

  it("sells in token units", async () => {
    const o = await order({ side: "sell", amount: "10" });
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    expect(sent).toMatchObject([{ fn: "sell", amountIn: 10n * ETH }]);
    expect((await read(o.id)).status).toBe("done");
  });

  it.each([
    ["over the per-trade limit", { amount: "0.003" }, walletOf(), /per-trade limit of 0\.002 ETH/],
    ["over today's cap", {}, walletOf({ spentToday: ETH / 100n - 1_000_000_000_000_000n }), /0\.009 of its 0\.01 ETH for today/],
    ["a paused vault", {}, walletOf({ paused: true }), /paused/],
    ["a revoked agent", {}, walletOf({ agent: "0x0000000000000000000000000000000000000000" }), /revoked/],
    ["too little ETH", {}, walletOf({ balance: ETH / 1000n }), /holds 0\.001 ETH/],
  ] as const)("sends nothing for %s, and says why", async (_name, over, wallet, words) => {
    const o = await order(over);
    const { ops, sent } = fake({}, wallet);
    await runOrders(deps(), ops, new Date());
    expect(sent).toEqual([]);
    const row = await read(o.id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(words);
    expect(row.error).toMatch(/Nothing was traded\.$/);
  });

  it("drops an order it reaches too late", async () => {
    const o = await order({ createdAt: new Date(Date.now() - ORDER_MAX_WAIT_MS - 1000) });
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    expect(sent).toEqual([]);
    expect(await read(o.id)).toMatchObject({ status: "failed" });
  });

  it("puts a vault revert into words", async () => {
    const o = await order();
    const { ops } = fake({ swap: async () => ({ ok: false, txId: hash(3), status: "reverted", revert: "OverDailyCap(1, 2, 3)" }) });
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "failed", txId: hash(3), error: "Your vault refused it: the vault's daily cap is used up. Nothing was traded." });
  });

  it("never sends twice: an unknown result is settled from the receipt", async () => {
    const o = await order();
    let result: { txId: string; status: "success" | "reverted" } | null = null;
    const { ops, sent } = fake({
      swap: async () => {
        sent.push({ fn: "swap", amountIn: 0n, minOut: 0n });
        return { ok: false, txId: hash(4), status: "UNKNOWN", error: "timeout" };
      },
      getTransactionResult: async () => result,
    });
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "unknown", txId: hash(4) });
    await runOrders(deps(), ops, new Date());
    expect(sent).toHaveLength(1);
    result = { txId: hash(4), status: "success" };
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "done", txStatus: "success" });
    expect(sent).toHaveLength(1);
  });

  it("an unknown order whose receipt never comes is failed after a while, and a reverted one is failed at once", async () => {
    const stuck = await order({ status: "unknown", txId: hash(6), sentAt: new Date(Date.now() - ORDER_NOT_FOUND_AFTER_MS - 1000) });
    const { ops } = fake();
    await runOrders(deps(), ops, new Date());
    expect(await read(stuck.id)).toMatchObject({ status: "failed", error: "The trade never reached Base. Nothing was traded." });
    await db.db.delete(chatOrders);
    const reverted = await order({ status: "unknown", txId: hash(7), sentAt: new Date() });
    await runOrders(deps(), fake({ getTransactionResult: async () => ({ txId: hash(7), status: "reverted" }) }).ops, new Date());
    expect(await read(reverted.id)).toMatchObject({ status: "failed", txStatus: "reverted" });
  });

  it("a crash mid-send leaves no hash: the order is failed once it is old, never sent again", async () => {
    const fresh = await order({ status: "sending", sentAt: new Date() });
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    expect(await read(fresh.id)).toMatchObject({ status: "sending" });
    await db.db.delete(chatOrders);
    const lost = await order({ status: "sending", sentAt: new Date(Date.now() - ORDER_UNSENT_AFTER_MS - 1000) });
    await runOrders(deps(), ops, new Date());
    expect(await read(lost.id)).toMatchObject({ status: "failed" });
    expect((await read(lost.id)).error).toMatch(/no transaction was recorded. Nothing was traded\.$/);
    expect(sent).toEqual([]);
  });
});
