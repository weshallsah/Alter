// Acceptance tests, docs/exits/contract.md §9 stage 5 (apps/worker exits): §3 latch, order, churn guard, fail closed,
// floor and self-pause, TokenWithdrawn. Real DB, fake ChainOps. Red until stage 5 (exit columns, agent.ts, exit-scan.ts).
import { syncVaultEvents, type Address, type PoolState, type VaultEvent, type WalletState } from "@alter/chain";
import { AgentEventDetailSchemas } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { byTrigger, LockLost, tick, type AgentDeps, type AgentWalletClient, type ChainOps } from "./agent.js";
import { backfillWithdrawals } from "./exit-scan.js";

const ACME = "0x00000000000000000000000000000000000000a1";
const A = { owner: "0x00000000000000000000000000000000000000d1", vault: "0x00000000000000000000000000000000000a0001" as Address };
const AGENT = "0x00000000000000000000000000000000000000ee";
const UNIT = 10n ** 18n;
const ETH = 10n ** 18n;
/** What the owner paid: 0.00002 ETH a token. Take profit +4% → 0.0000208; stop loss −6% → 0.0000188. */
const COST = 0.00002;
const TP_LINE = COST * 1.04;
const SL_LINE = COST * 0.94;
const hash = (n: number | string) => `0x${String(n).padStart(64, "0")}`;
const MIN = 60_000;

/** The fake chain's state; tests change it between ticks. Spot equals what a sale brings (no fee), so slippage is 0. */
interface World {
  quote: number;
  held: bigint;
  sells: { units: bigint }[];
  swaps: { amountIn: bigint }[];
  sellResult: (n: number) => { ok: boolean; txId: string | null; status: string; error?: string };
  receipts: Record<string, "success" | "reverted">;
}

function fakeOps(w: World): ChainOps {
  const pool = (): PoolState => ({
    token: { tokenId: ACME, address: ACME as Address, symbol: "ACME", decimals: 18 },
    pair: "0x00000000000000000000000000000000000ffff1",
    reserveEth: 1n,
    reserveToken: 1n,
    priceEth: w.quote,
  });
  return {
    async readWallet(address): Promise<WalletState> {
      return {
        address,
        contractId: address,
        owner: address,
        agent: address,
        paused: false,
        perTradeLimit: ETH / 500n,
        dailyCap: ETH / 100n,
        spentToday: 0n,
        balance: ETH / 10n,
        tokens: w.held > 0n ? [{ tokenId: ACME, balance: w.held }] : [],
      };
    },
    getPool: async () => pool(),
    quoteEthToToken: async (wei) => BigInt(Math.round((Number(wei) / 1e18 / w.quote) * 1e18)),
    quoteTokenToEth: async (units) => BigInt(Math.round((Number(units) / 1e18) * w.quote * 1e18)),
    async swap(_c, _a, [, amountIn]) {
      w.swaps.push({ amountIn });
      return { ok: true, txId: hash(w.swaps.length), status: "success" };
    },
    async sell(_c, _a, [, units]) {
      w.sells.push({ units });
      return w.sellResult(w.sells.length) as never;
    },
    vaultVersion: async () => 2,
    async getTransactionResult(txId) {
      const status = w.receipts[txId];
      return status ? { txId, status } : null;
    },
  } as ChainOps;
}

describe("exit cards in the worker tick", () => {
  let db: TestDatabase;
  let logs: string[];
  let w: World;

  beforeEach(async () => {
    db = await createTestDatabase();
    logs = [];
    w = { quote: COST, held: 100n * UNIT, sells: [], swaps: [], sellResult: (n) => ({ ok: true, txId: hash(100 + n), status: "success" }), receipts: {} };
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (): AgentDeps => ({ db: db.db, walletClient: {} as AgentWalletClient, config: { agentId: AGENT, agentKey: "unused" }, log: (m) => logs.push(m), chain: fakeOps(w) });
  const run = () => tick(deps());

  /** A vault that bought `units` ACME at COST, scanned (withdrawals too), with a Charter. */
  async function setup(o: { units?: bigint; maxTradeAmount?: number; scanned?: boolean } = {}) {
    const units = o.units ?? 100n * UNIT;
    await db.db.insert(schema.vaults).values({ ownerAccountId: A.owner, ownerEvm: A.owner, contractId: A.vault, address: A.vault, deployTx: hash(1), deployBlock: 1n });
    await db.db.insert(schema.charters).values({
      ownerAccountId: A.owner,
      version: 1,
      hash: "charter-a",
      statement: "test",
      allowedTokens: [ACME],
      bannedTokens: [],
      maxTradeAmount: o.maxTradeAmount ?? 0.002,
      dailyCapAmount: 0.01,
      maxSlippageBps: 100,
      createdAt: new Date(Date.now() - 3_600_000),
    });
    await addBuy(10, units, COST);
    await db.db.insert(schema.vaultScans).values({ vault: A.vault, lastBlock: 100n });
    if (o.scanned !== false) await db.db.execute(sql`update vault_scans set withdrawn_scanned = true where vault = ${A.vault}`);
  }

  /** A stored Swapped event: `units` raw ACME bought at `price` ETH a token. */
  async function addBuy(block: number, units: bigint, price: number) {
    const wei = BigInt(Math.round((Number(units) / 1e18) * price * 1e18));
    await db.db.insert(schema.vaultEvents).values({
      vault: A.vault,
      blockNumber: BigInt(block),
      logIndex: 0,
      txHash: hash(`b${block}`),
      kind: "swapped",
      args: { caller: AGENT, tokenOut: ACME, amountIn: String(wei), amountOut: String(units), byOwner: false },
    });
  }

  /** An exit card; the exit columns are written with raw SQL (they come with the stage-5 migration). */
  async function addExit(leg: "take_profit" | "stop_loss", o: { status?: "armed" | "paused"; sellPct?: number; latchedAt?: number } = {}) {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: A.owner,
        sourceText: `exit ${leg}`,
        conditions: { costChangePct: leg === "take_profit" ? 4 : -6, minMinutesSinceLastTrade: 5, maxExposurePct: 0 } as never,
        action: { side: "sell", tokenOut: ACME, sellPct: o.sellPct ?? 25 },
        status: o.status ?? "armed",
        updatedAt: new Date(Date.now() - 3_600_000),
      })
      .returning();
    await db.db.execute(
      sql`update cards set "exit" = ${JSON.stringify({ leg })}::jsonb, exit_latched = ${o.latchedAt !== undefined}, exit_line_eth = ${o.latchedAt ?? null} where id = ${row!.id}`,
    );
    return row!;
  }

  async function addDipBuy() {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: A.owner,
        sourceText: "dip buy",
        conditions: { priceChangePct: -0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
        action: { tokenOut: ACME, sizeAmount: 0.001 },
        status: "armed",
        updatedAt: new Date(Date.now() - 3_600_000),
      })
      .returning();
    return row!;
  }

  const exitCols = async (id: string) =>
    (await db.db.execute(sql`select status, exit_latched, exit_line_eth, status_note, updated_at from cards where id = ${id}`)).rows[0] as {
      status: string;
      exit_latched: boolean;
      exit_line_eth: number | null;
      status_note: string | null;
      updated_at: Date;
    };
  const evals = async (cardId: string) =>
    (await db.db.select().from(schema.agentEvents).where(eq(schema.agentEvents.cardId, cardId)).orderBy(schema.agentEvents.id))
      .filter((e) => e.kind === "card_eval")
      .map((e) => e.detail as { outcome: string; note?: string; cost?: Record<string, unknown> });
  const lastOutcome = async (cardId: string) => (await evals(cardId)).at(-1)?.outcome;
  /** Move every intent and decision back, past the card wait and the 5-minute trade gap. */
  const backdate = async (minutes = 10) => {
    await db.db.execute(sql`update intents set created_at = created_at - make_interval(mins => ${minutes})`);
    await db.db.execute(sql`update decisions set created_at = created_at - make_interval(mins => ${minutes})`);
  };
  /** An intent of the card with one decision, `minutesAgo`. */
  async function pastTrade(
    cardId: string,
    minutesAgo: number,
    decision: { verdict: "allow" | "ask" | "refuse"; txId: string | null; txStatus: string | null; failedCheck?: string } | null,
  ) {
    const at = new Date(Date.now() - minutesAgo * MIN);
    const [intent] = await db.db
      .insert(schema.intents)
      .values({ cardId, side: "sell", tokenIn: "ETH", tokenOut: ACME, amountIn: 0.0005, tokenAmount: 25, expectedSlippageBps: 0, hash: `i-${cardId}-${minutesAgo}`, reason: "r", createdAt: at })
      .returning();
    if (decision) {
      await db.db.insert(schema.decisions).values({ intentId: intent!.id, verdict: decision.verdict, failedCheck: decision.failedCheck ?? null, checks: [], charterHash: "charter-a", explanation: "e", txId: decision.txId, txStatus: decision.txStatus, createdAt: at });
    }
    return intent!;
  }

  describe("latch", () => {
    it("take profit fires once per crossing; 3 more ticks above give 0 sells", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([{ units: 25n * UNIT }]);
      const after = await exitCols(tp.id);
      expect(after.exit_latched).toBe(true);
      expect(after.exit_line_eth).toBeCloseTo(TP_LINE, 12);
      for (let i = 0; i < 3; i++) {
        await backdate();
        await run();
      }
      expect(w.sells).toHaveLength(1);
      expect(await lastOutcome(tp.id)).toBe("latched");
    });

    it("quote under the stored line, then above: 1 more sell", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      await backdate();
      w.quote = 0.00002;
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
      expect(w.sells).toHaveLength(1);
      await backdate();
      w.quote = 0.000021;
      await run();
      expect(w.sells).toHaveLength(2);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
    });

    it("the stored line, not a recomputed one, clears the latch", async () => {
      await setup();
      const sl = await addExit("stop_loss");
      w.quote = 0.0000185;
      await run();
      expect(w.sells).toHaveLength(1);
      expect((await exitCols(sl.id)).exit_line_eth).toBeCloseTo(SL_LINE, 12);
      // An own re-buy at half the price lowers the average to 0.000015 and a recomputed line to 0.0000141.
      await addBuy(20, 100n * UNIT, 0.00001);
      w.held = 200n * UNIT;
      await backdate();
      // 0.0000185 is above the recomputed line but not above the stored 0.0000188: no clear, no sell.
      await run();
      expect((await exitCols(sl.id)).exit_latched).toBe(true);
      expect(w.sells).toHaveLength(1);
    });

    it("a recovery inside the trade gap still clears; updated_at unchanged", async () => {
      await setup();
      const tp = await addExit("take_profit");
      const before = (await exitCols(tp.id)).updated_at;
      w.quote = 0.000021;
      await run();
      // No backdate: the 5-minute trade gap is on.
      w.quote = 0.00002;
      await run();
      const after = await exitCols(tp.id);
      expect(after.exit_latched).toBe(false);
      expect(after.exit_line_eth).toBeNull();
      expect(after.updated_at.getTime()).toBe(before.getTime());
    });

    it("latch writes don't move updated_at", async () => {
      await setup();
      const tp = await addExit("take_profit");
      const before = (await exitCols(tp.id)).updated_at;
      w.quote = 0.000021;
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
      expect((await exitCols(tp.id)).updated_at.getTime()).toBe(before.getTime());
    });

    it("the latch is written before the sale is sent", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      const seen: boolean[] = [];
      const ops = fakeOps(w);
      const sell = ops.sell;
      ops.sell = async (...args) => {
        seen.push((await exitCols(tp.id)).exit_latched);
        return sell(...args);
      };
      await tick({ ...deps(), chain: ops });
      expect(seen).toEqual([true]);
    });
  });

  describe("clearing on a failed sale", () => {
    it("revert clears the latch", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      w.sellResult = (n) => ({ ok: false, txId: hash(100 + n), status: "reverted", error: "reverted" });
      await run();
      expect(w.sells).toHaveLength(1);
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("UNKNOWN keeps", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      w.sellResult = (n) => ({ ok: false, txId: hash(100 + n), status: "UNKNOWN", error: "timeout" });
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
    });

    it("a throw other than LockLost clears", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      const ops = fakeOps(w);
      ops.sell = async () => {
        throw new Error("rpc refused");
      };
      await tick({ ...deps(), chain: ops }).catch(() => undefined);
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("NOT_FOUND settle clears", async () => {
      await setup();
      // Paused: the clear comes from the settle, not from a new evaluation.
      const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
      await pastTrade(tp.id, 20, { verdict: "allow", txId: hash(5), txStatus: "UNKNOWN" });
      w.quote = 0.000021;
      await run();
      const [settled] = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"));
      expect(settled).toMatchObject({ txStatus: "NOT_FOUND" });
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("a reverted settle clears", async () => {
      await setup();
      const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
      await pastTrade(tp.id, 3, { verdict: "allow", txId: hash(6), txStatus: "UNKNOWN" });
      w.receipts[hash(6)] = "reverted";
      w.quote = 0.000021;
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("orphan clears", async () => {
      await setup();
      const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
      await pastTrade(tp.id, 3, null);
      w.quote = 0.000021;
      await run();
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("only the newest intent may clear", async () => {
      await setup();
      const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
      // An older trade that reverts, then a newer one that went through.
      await pastTrade(tp.id, 30, { verdict: "allow", txId: hash(7), txStatus: "UNKNOWN" });
      await pastTrade(tp.id, 1, { verdict: "allow", txId: hash(8), txStatus: "success" });
      w.receipts[hash(7)] = "reverted";
      w.quote = 0.000021;
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
    });

    describe("asks", () => {
      async function ask(minutesAgo = 1) {
        await setup();
        const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
        const intent = await pastTrade(tp.id, minutesAgo, { verdict: "ask", txId: null, txStatus: null });
        const [row] = await db.db.insert(schema.approvals).values({ ownerAccountId: A.owner, intentId: intent.id, status: "pending" }).returning();
        w.quote = 0.000021;
        return { tp, approval: row! };
      }

      it("pending ask keeps", async () => {
        const { tp } = await ask();
        await run();
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });

      it("expired ask clears", async () => {
        const { tp, approval } = await ask(40);
        await db.db.update(schema.approvals).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.approvals.id, approval.id));
        await run();
        await run();
        expect((await exitCols(tp.id)).exit_latched).toBe(false);
      });

      it("declined ask clears", async () => {
        const { tp, approval } = await ask();
        await db.db.update(schema.approvals).set({ status: "rejected", note: "too big", decidedAt: new Date() }).where(eq(schema.approvals.id, approval.id));
        await run();
        await run();
        expect((await exitCols(tp.id)).exit_latched).toBe(false);
      });

      it("approved ask whose transaction reverted clears", async () => {
        const { tp, approval } = await ask();
        await db.db.update(schema.approvals).set({ status: "approved", txId: hash(77), decidedAt: new Date() }).where(eq(schema.approvals.id, approval.id));
        w.receipts[hash(77)] = "reverted";
        await run();
        await run();
        expect((await exitCols(tp.id)).exit_latched).toBe(false);
      });

      it("an over-limit take profit asks, and the ask latches", async () => {
        await setup({ maxTradeAmount: 0.0001 });
        const tp = await addExit("take_profit");
        w.quote = 0.000021;
        await run();
        expect(w.sells).toEqual([]);
        expect(await db.db.select().from(schema.approvals)).toHaveLength(1);
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });
    });

    it("crash after send (LockLost before the decision): no second send next tick", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      const ops = fakeOps(w);
      ops.sell = async (_c, _a, [, units]) => {
        w.sells.push({ units });
        throw new LockLost("lock lost");
      };
      await expect(tick({ ...deps(), chain: ops })).rejects.toBeInstanceOf(LockLost);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
      await run();
      expect(w.sells).toHaveLength(1);
    });
  });

  describe("order and churn guard", () => {
    it("stop loss runs before take profit and before a dip-buy card on the same token", async () => {
      const buy = { action: { tokenOut: ACME }, conditions: { priceChangePct: -2 } };
      const tp = { action: { tokenOut: ACME }, conditions: { costChangePct: 4 }, exit: { leg: "take_profit" } };
      const sl = { action: { tokenOut: ACME }, conditions: { costChangePct: -6 }, exit: { leg: "stop_loss" } };
      expect(byTrigger([buy, tp, sl] as never[])).toEqual([sl, tp, buy]);

      await setup();
      const dip = await addDipBuy();
      const stop = await addExit("stop_loss");
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: COST, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * MIN) });
      w.quote = 0.0000185;
      await run();
      const intents = await db.db.select().from(schema.intents);
      expect(intents.map((i) => i.cardId)).toEqual([stop.id]);
      expect(w.swaps).toEqual([]);
      expect(await lastOutcome(dip.id)).toBe("token_busy");
    });

    it("a latched take profit clears while a dip buy acts on the same token", async () => {
      await setup();
      const tp = await addExit("take_profit", { latchedAt: TP_LINE });
      const dip = await addDipBuy();
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: 0.0000204, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * MIN) });
      // Under the stored take-profit line, and a 2% dip: the dip buy acts this tick, and the take profit still clears.
      w.quote = 0.00002;
      await run();
      expect(w.swaps).toHaveLength(1);
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
      expect(await lastOutcome(dip.id)).toBe("trigger");
    });

    it("clear-first runs before token_busy: a stop loss sells and the latched take profit still clears", async () => {
      await setup();
      const stop = await addExit("stop_loss");
      const tp = await addExit("take_profit", { latchedAt: TP_LINE });
      // Under the stop line (0.0000188) and so under the take profit's stored line (0.0000208).
      w.quote = 0.0000185;
      await run();
      expect(w.sells).toEqual([{ units: 25n * UNIT }]);
      expect((await db.db.select().from(schema.intents)).map((i) => i.cardId)).toEqual([stop.id]);
      // The stop loss acted on ACME first, so the take profit is token_busy, and its latch was cleared before that.
      expect(await lastOutcome(tp.id)).toBe("token_busy");
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
    });

    it("clear-first runs before backing_off: a refused latched card clears on a recovery", async () => {
      await setup();
      const tp = await addExit("take_profit", { latchedAt: TP_LINE });
      // Refused 1 minute ago: the card backs off for 10 minutes (cooldown 5 × 2).
      await pastTrade(tp.id, 1, { verdict: "refuse", txId: null, txStatus: null, failedCheck: "daily_cap" });
      w.quote = 0.00002;
      await run();
      expect(await lastOutcome(tp.id)).toBe("backing_off");
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
      expect(w.sells).toEqual([]);
    });

    it("clear-first runs before waiting_approval: a latched card with a pending ask clears when the quote crosses back", async () => {
      await setup();
      const tp = await addExit("take_profit", { latchedAt: TP_LINE });
      const intent = await pastTrade(tp.id, 1, { verdict: "ask", txId: null, txStatus: null });
      await db.db.insert(schema.approvals).values({ ownerAccountId: A.owner, intentId: intent.id, status: "pending" });
      // Back under the stored 0.0000208 line.
      w.quote = 0.00002;
      await run();
      expect(await lastOutcome(tp.id)).toBe("waiting_approval");
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
      expect(w.sells).toEqual([]);
    });

    it("dip-buy + stop loss on one falling series: 1 sell, 0 buys until q > stored line, then buys allowed", async () => {
      await setup();
      const dip = await addDipBuy();
      const stop = await addExit("stop_loss");
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: COST, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * MIN) });
      w.quote = 0.0000185;
      await run();
      expect(w.sells).toHaveLength(1);
      await backdate();
      await run();
      expect(w.swaps).toEqual([]);
      const held = (await evals(dip.id)).at(-1)!;
      expect(held.outcome).toBe("stop_loss_hold");
      expect(held.note).toBe("your stop loss on ACME sold; buying is held until the price is back above your stop line");
      // A skip only: no intent, no decision, no status_note.
      expect((await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, dip.id)))).toEqual([]);
      expect((await exitCols(dip.id)).status_note).toBeNull();
      // Back above the stored 0.0000188 line: the latch clears and the buy may go.
      await backdate();
      w.quote = 0.0000195;
      await run();
      expect((await exitCols(stop.id)).exit_latched).toBe(false);
      expect(w.swaps).toHaveLength(1);
      expect(w.sells).toHaveLength(1);
    });
  });

  describe("fail closed", () => {
    it("balance < held: 0 intents, holding_mismatch, exact status_note; cleared when it no longer applies", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.held = 90n * UNIT;
      w.quote = 0.000021;
      await run();
      expect(await db.db.select().from(schema.intents)).toEqual([]);
      expect(await lastOutcome(tp.id)).toBe("holding_mismatch");
      const note = await exitCols(tp.id);
      expect(note.status_note).toBe(
        "Not selling ACME: the vault holds 90 but its trades add up to 100. Some ACME left the vault in a way Alter can't see, so it can't tell what you paid.",
      );
      expect(note.status).toBe("armed");
      w.held = 100n * UNIT;
      await run();
      expect((await exitCols(tp.id)).status_note).toBeNull();
      expect(w.sells).toHaveLength(1);
    });

    it("known cost under 50%: cost_unknown with its status_note", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.held = 250n * UNIT;
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([]);
      expect(await lastOutcome(tp.id)).toBe("cost_unknown");
      expect((await exitCols(tp.id)).status_note).toBe("Not selling ACME: only 100 of your 250 ACME came from Alter's trades, so what you paid is unknown.");
    });

    it("no quote → no_price", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      const ops = fakeOps(w);
      ops.quoteTokenToEth = async () => 0n;
      await tick({ ...deps(), chain: ops });
      expect(w.sells).toEqual([]);
      expect(await lastOutcome(tp.id)).toBe("no_price");
    });
  });

  describe("floor rule and self-pause", () => {
    it("remainder under F sells 100%", async () => {
      // 3 ACME at 0.000021: 25% leaves 2.25 ACME (0.0000473 ETH, under 0.00005), so the whole 3 is sold.
      await setup({ units: 3n * UNIT });
      w.held = 3n * UNIT;
      await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([{ units: 3n * UNIT }]);
    });

    it("sale under F pauses with the note", async () => {
      await setup({ units: 2n * UNIT });
      w.held = 2n * UNIT;
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([]);
      const c = await exitCols(tp.id);
      expect(c.status).toBe("paused");
      expect(c.status_note).toBe("Paused: this sale would be worth 0.000042 ETH, under the 0.00005 ETH least Alter trades.");
      expect(await lastOutcome(tp.id)).toBe("exit_paused");
    });

    it("balance 0 pauses with the note", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.held = 0n;
      w.quote = 0.000021;
      await run();
      const c = await exitCols(tp.id);
      expect(c.status).toBe("paused");
      expect(c.status_note).toBe("Paused: you hold no ACME now.");
      expect(await lastOutcome(tp.id)).toBe("exit_paused");
    });

    it("pause keeps the latch", async () => {
      await setup();
      const sl = await addExit("stop_loss", { latchedAt: SL_LINE });
      w.held = 0n;
      w.quote = 0.0000185;
      await run();
      const c = await exitCols(sl.id);
      expect(c.status).toBe("paused");
      expect(c.exit_latched).toBe(true);
    });
  });

  describe("withdrawals", () => {
    it("TokenWithdrawn is stored as kind withdrawn with lower-case token", async () => {
      const saved: VaultEvent[] = [];
      const store = {
        lastBlock: async () => null,
        save: async (_v: Address, events: VaultEvent[]) => void saved.push(...events),
        load: async () => saved,
      };
      const seenEvents: string[] = [];
      const client = {
        getBlockNumber: async () => 20n,
        getLogs: async (o: { events: { name: string }[] }) => {
          seenEvents.push(...o.events.map((e) => e.name));
          return [
            {
              eventName: "TokenWithdrawn",
              blockNumber: 12n,
              logIndex: 3,
              transactionHash: hash(12),
              args: { token: "0x00000000000000000000000000000000000000A1", to: A.owner, amount: 5n * UNIT },
            },
          ];
        },
      };
      await syncVaultEvents(A.vault, { store, fromBlock: 10n, toBlock: 20n, client: client as never });
      expect(seenEvents).toContain("TokenWithdrawn");
      expect(saved).toEqual([
        { vault: A.vault, blockNumber: 12n, logIndex: 3, txHash: hash(12), kind: "withdrawn", args: { token: ACME, to: A.owner, amount: String(5n * UNIT) } },
      ]);
    });

    it("backfill sets withdrawn_scanned and deletes nothing", async () => {
      await setup({ scanned: false });
      const reads: [bigint, bigint][] = [];
      await backfillWithdrawals(
        {
          db: db.db,
          readWithdrawn: async (_vault, from, to) => {
            reads.push([from, to]);
            return [{ blockNumber: 50n, logIndex: 1, transactionHash: hash(50), args: { token: ACME, to: A.owner, amount: 10n * UNIT } }];
          },
        },
        { address: A.vault, deployBlock: 1n },
      );
      expect(reads).toEqual([[1n, 100n]]);
      const rows = await db.db.select().from(schema.vaultEvents).where(eq(schema.vaultEvents.vault, A.vault)).orderBy(schema.vaultEvents.blockNumber);
      expect(rows.map((r) => r.kind)).toEqual(["swapped", "withdrawn"]);
      expect(rows[1]!.args).toEqual({ token: ACME, to: A.owner, amount: String(10n * UNIT) });
      const scan = (await db.db.execute(sql`select last_block, withdrawn_scanned from vault_scans where vault = ${A.vault}`)).rows[0] as { last_block: string; withdrawn_scanned: boolean };
      expect(scan).toEqual({ last_block: "100", withdrawn_scanned: true });
    });

    it("before backfill: cost_pending", async () => {
      // fakeOps has no readWithdrawn, so tick never runs the backfill (no RPC) and exit cards wait.
      await setup({ scanned: false });
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([]);
      expect(await lastOutcome(tp.id)).toBe("cost_pending");
    });

    it("with ChainOps.readWithdrawn, the tick backfills once, then sells from the shrunk lots", async () => {
      await setup({ scanned: false });
      await addExit("take_profit");
      w.held = 90n * UNIT;
      w.quote = 0.000021;
      const reads: [bigint, bigint][] = [];
      const ops: ChainOps = {
        ...fakeOps(w),
        readWithdrawn: async (_vault, from, to) => {
          reads.push([from, to]);
          return [{ blockNumber: 50n, logIndex: 1, transactionHash: hash(50), args: { token: ACME, to: A.owner, amount: 10n * UNIT } }];
        },
      };
      await tick({ ...deps(), chain: ops });
      expect(reads).toEqual([[1n, 100n]]);
      expect(w.sells).toEqual([{ units: (90n * UNIT * 25n) / 100n }]);
      await backdate();
      await tick({ ...deps(), chain: ops });
      // Once per vault: withdrawn_scanned is now true.
      expect(reads).toHaveLength(1);
    });

    it("a withdrawal shrinks the lots: 100 bought, 10 withdrawn, balance 90 sells 25% of 90", async () => {
      await setup();
      await db.db.insert(schema.vaultEvents).values({ vault: A.vault, blockNumber: 30n, logIndex: 0, txHash: hash(30), kind: "withdrawn" as never, args: { token: ACME, to: A.owner, amount: String(10n * UNIT) } });
      await addExit("take_profit");
      w.held = 90n * UNIT;
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([{ units: (90n * UNIT * 25n) / 100n }]);
    });
  });

  describe("events and end to end", () => {
    it("card_eval carries cost and parses with AgentEventDetailSchemas", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      const [fired] = (await db.db.select().from(schema.agentEvents).where(and(eq(schema.agentEvents.cardId, tp.id), eq(schema.agentEvents.kind, "card_eval")))).map((e) => e.detail);
      const parsed = AgentEventDetailSchemas.card_eval.parse(fired) as Record<string, any>;
      expect(parsed.outcome).toBe("trigger");
      expect(parsed.trigger).toBeUndefined();
      expect(parsed.cost).toMatchObject({ linePct: 4, latched: true, pass: true });
      expect(parsed.cost.priceEth).toBeCloseTo(0.000021, 12);
      expect(parsed.cost.avgCostEth).toBeCloseTo(COST, 12);
      expect(parsed.cost.lineEth).toBeCloseTo(TP_LINE, 12);
      expect(parsed.cooldown).toBeDefined();
      expect(parsed.exposure).toMatchObject({ maxPct: 0 });
    });

    it("a cost card runs end to end through runCard and reads no price_points window", async () => {
      await setup();
      const tp = await addExit("take_profit");
      // No price points at all: a window card could not fire; a cost card reads its quote instead.
      expect(await db.db.select().from(schema.pricePoints)).toEqual([]);
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([{ units: 25n * UNIT }]);
      const [intent] = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, tp.id));
      expect(intent).toMatchObject({ side: "sell", tokenOut: ACME, tokenAmount: 25 });
      expect(intent!.reason).toMatch(/above your average buy price/);
      const [decision] = await db.db.select().from(schema.decisions);
      expect(decision).toMatchObject({ verdict: "allow", txId: hash(101) });
    });
  });

  describe("migration", () => {
    it("migration: old cards have exit null, exit_latched false", async () => {
      const [old] = await db.db
        .insert(schema.cards)
        .values({
          ownerAccountId: A.owner,
          sourceText: "old",
          conditions: { priceChangePct: -1, windowMin: 5, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
          action: { tokenOut: ACME, sizeAmount: 0.001 },
          status: "armed",
        })
        .returning();
      expect(await exitCols(old!.id)).toMatchObject({ exit_latched: false, exit_line_eth: null, status_note: null });
      const r = (await db.db.execute(sql`select "exit" from cards where id = ${old!.id}`)).rows[0] as { exit: unknown };
      expect(r.exit).toBeNull();
      const dismissals = await db.db.execute(sql`select count(*)::int as n from exit_dismissals`);
      expect((dismissals.rows[0] as { n: number }).n).toBe(0);
    });

    it("unique index refuses a second armed leg of the same kind", async () => {
      await addExit("take_profit");
      await expect(addExit("take_profit")).rejects.toThrow();
      // A paused one, and the other leg, are fine.
      await addExit("take_profit", { status: "paused" });
      await addExit("stop_loss");
    });
  });
});
