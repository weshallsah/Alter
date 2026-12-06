import type { Address, PoolState, WalletState } from "@alter/chain";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import type { Client } from "@hashgraph/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentDeps, ChainOps } from "./agent.js";
import { ORDER_MAX_WAIT_MS, ORDER_UNSENT_AFTER_MS, orderMemo, runOrders, toUnits } from "./orders.js";

const SAUCE = "0.0.1183558";
const SAUCE_ADDR = "0x0000000000000000000000000000000000120f46" as Address;
const OWNER = "0.0.1001";
const VAULT = "0x00000000000000000000000000000000000a0001" as Address;
const { chatOrders, vaults } = schema;

const walletOf = (over: Partial<WalletState> = {}): WalletState => ({
  address: VAULT,
  contractId: "0.0.1",
  owner: VAULT,
  agent: VAULT,
  paused: false,
  perTradeLimit: 200_000_000n,
  dailyCap: 1_000_000_000n,
  spentToday: 0n,
  balance: 10_000_000_000n,
  tokens: [{ tokenId: SAUCE, balance: 50_000_000n }],
  ...over,
});

const pool: PoolState = {
  token: { tokenId: SAUCE, address: SAUCE_ADDR, symbol: "SAUCE", decimals: 6 },
  pair: "0x00000000000000000000000000000000000ffff1",
  reserveHbar: 1n,
  reserveToken: 1n,
  priceHbar: 0.02,
};

function fake(over: Partial<ChainOps> = {}, wallet: WalletState = walletOf()) {
  const sent: { fn: "swap" | "sell"; amountIn: bigint; minOut: bigint; memo?: string }[] = [];
  const ops = {
    readWallet: async () => wallet,
    getPool: async () => pool,
    // 1 HBAR -> 50 SAUCE; 1 SAUCE -> 0.02 HBAR.
    quoteHbarToToken: async (tinybar: bigint) => (tinybar * 50n) / 100n,
    quoteTokenToHbar: async (units: bigint) => units * 2n,
    swap: async (_c: Client, _w: Address, [, amountIn, minOut]: [Address, bigint, bigint], memo?: string) => {
      sent.push({ fn: "swap", amountIn, minOut, memo });
      return { ok: true, txId: "0.0.9@1.0", status: "SUCCESS" };
    },
    sell: async (_c: Client, _w: Address, [, amountIn, minOut]: [Address, bigint, bigint], memo?: string) => {
      sent.push({ fn: "sell", amountIn, minOut, memo });
      return { ok: true, txId: "0.0.9@2.0", status: "SUCCESS" };
    },
    vaultVersion: async () => 2,
    getTransactionResult: async () => null,
    findTransactionByMemo: async () => null,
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
    await db.db.insert(vaults).values({ ownerAccountId: OWNER, ownerEvm: VAULT, contractId: "0.0.1", address: VAULT, deployTx: "0.0.9@0.0" });
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (): AgentDeps => ({
    db: db.db,
    client: {} as Client,
    config: { agentId: "0.0.9", agentKey: "k", topicId: "0.0.5" },
    log: (m) => logs.push(m),
  });
  const order = async (over: Partial<typeof chatOrders.$inferInsert> = {}) =>
    (await db.db.insert(chatOrders).values({ ownerAccountId: OWNER, side: "buy", tokenId: SAUCE, tokenSymbol: "SAUCE", amount: "1.5", ...over }).returning())[0]!;
  const read = async (id: string) => (await db.db.select().from(chatOrders).where(eq(chatOrders.id, id)))[0]!;

  it("reads amounts without floating point", () => {
    expect(toUnits("1.5", 8)).toBe(150_000_000n);
    expect(toUnits("0.000000001", 8)).toBeNull();
    expect(toUnits("abc", 8)).toBeNull();
  });

  it("buys with the agent key: swap with the order's memo and the minimum from the quote less 1% slippage", async () => {
    const o = await order();
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    expect(sent).toEqual([{ fn: "swap", amountIn: 150_000_000n, minOut: (75_000_000n * 9900n) / 10_000n, memo: orderMemo(o.id) }]);
    expect(await read(o.id)).toMatchObject({ status: "done", txId: "0.0.9@1.0", txStatus: "SUCCESS", error: null });
    // A second pass sends nothing more.
    await runOrders(deps(), ops, new Date());
    expect(sent).toHaveLength(1);
  });

  it("sells in token units", async () => {
    const o = await order({ side: "sell", amount: "10" });
    const { ops, sent } = fake();
    await runOrders(deps(), ops, new Date());
    expect(sent).toMatchObject([{ fn: "sell", amountIn: 10_000_000n }]);
    expect((await read(o.id)).status).toBe("done");
  });

  it.each([
    ["over the per-trade limit", { amount: "3" }, walletOf(), /per-trade limit of 2 HBAR/],
    ["over today's cap", {}, walletOf({ spentToday: 900_000_000n }), /9 of its 10 HBAR for today/],
    ["a paused vault", {}, walletOf({ paused: true }), /paused/],
    ["a revoked agent", {}, walletOf({ agent: "0x0000000000000000000000000000000000000000" }), /revoked/],
    ["too little HBAR", {}, walletOf({ balance: 100_000_000n }), /holds 1 HBAR/],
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
    const { ops } = fake({ swap: async () => ({ ok: false, txId: "0.0.9@3.0", status: "CONTRACT_REVERT_EXECUTED", revert: "OverDailyCap(1, 2, 3)" }) });
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "failed", txId: "0.0.9@3.0", error: "Your vault refused it: the vault's daily cap is used up. Nothing was traded." });
  });

  it("never sends twice: an unknown result is settled from the mirror node", async () => {
    const o = await order();
    let result: { txId: string; status: string } | null = null;
    const { ops, sent } = fake({
      swap: async () => {
        sent.push({ fn: "swap", amountIn: 0n, minOut: 0n });
        return { ok: false, txId: "0.0.9@4.0", status: "UNKNOWN", error: "timeout" };
      },
      getTransactionResult: async () => result,
    });
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "unknown", txId: "0.0.9@4.0" });
    await runOrders(deps(), ops, new Date());
    expect(sent).toHaveLength(1);
    result = { txId: "0.0.9@4.0", status: "SUCCESS" };
    await runOrders(deps(), ops, new Date());
    expect(await read(o.id)).toMatchObject({ status: "done", txStatus: "SUCCESS" });
    expect(sent).toHaveLength(1);
  });

  it("a crash mid-send is settled by the memo: found means done, not found in time means not sent", async () => {
    const found = await order({ status: "sending", sentAt: new Date() });
    const { ops, sent } = fake({ findTransactionByMemo: async (_payer, memo) => (memo === orderMemo(found.id) ? { txId: "0.0.9@5.0", status: "SUCCESS" } : null) });
    await runOrders(deps(), ops, new Date());
    expect(await read(found.id)).toMatchObject({ status: "done", txId: "0.0.9@5.0" });
    await db.db.delete(chatOrders);
    const lost = await order({ status: "sending", sentAt: new Date(Date.now() - ORDER_UNSENT_AFTER_MS - 1000) });
    await runOrders(deps(), ops, new Date());
    expect(await read(lost.id)).toMatchObject({ status: "failed", error: "The trade never reached Hedera. Nothing was traded." });
    expect(sent).toEqual([]);
  });
});
