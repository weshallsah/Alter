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

/**
 * The fake chain's state; tests change it between ticks.
 * Flat mode (amm null): spot equals what a sale brings (no fee), so slippage is 0; the reserves are 10^12 tokens deep and
 * priced at `quote`, so a sale's own move is nil (§3.4 spotAfter ≈ spot).
 * AMM mode: a constant-product pool with the 0.3% fee, whole units; a sale moves it and lowers `held` (§3.4 worked case).
 */
interface World {
  quote: number;
  held: bigint;
  amm: { eth: number; tok: number } | null;
  sells: { units: bigint }[];
  swaps: { amountIn: bigint }[];
  sellResult: (n: number) => { ok: boolean; txId: string | null; status: string; error?: string };
  receipts: Record<string, "success" | "reverted">;
}

/** 0.997·u·E/(T + 0.997·u), whole units. */
const ammOut = (u: number, a: { eth: number; tok: number }) => (0.997 * u * a.eth) / (a.tok + 0.997 * u);
const wei = (eth: number) => BigInt(Math.round(eth * 1e18));
const DEEP = 10n ** 12n;

function fakeOps(w: World): ChainOps {
  const pool = (): PoolState => ({
    token: { tokenId: ACME, address: ACME as Address, symbol: "ACME", decimals: 18 },
    pair: "0x00000000000000000000000000000000000ffff1",
    reserveEth: w.amm ? wei(w.amm.eth) : BigInt(Math.round(w.quote * 1e12)) * ETH,
    reserveToken: w.amm ? BigInt(Math.round(w.amm.tok * 1e6)) * 10n ** 12n : DEEP * UNIT,
    priceEth: w.amm ? w.amm.eth / w.amm.tok : w.quote,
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
    quoteEthToToken: async (amount) => BigInt(Math.round((Number(amount) / 1e18 / (w.amm ? w.amm.eth / w.amm.tok : w.quote)) * 1e18)),
    quoteTokenToEth: async (units) => wei(w.amm ? ammOut(Number(units) / 1e18, w.amm) : (Number(units) / 1e18) * w.quote),
    async swap(_c, _a, [, amountIn]) {
      w.swaps.push({ amountIn });
      return { ok: true, txId: hash(w.swaps.length), status: "success" };
    },
    async sell(_c, _a, [, units]) {
      w.sells.push({ units });
      if (w.amm) {
        // The sale moves the pool and leaves the vault.
        const u = Number(units) / 1e18;
        const out = ammOut(u, w.amm);
        w.amm = { eth: w.amm.eth - out, tok: w.amm.tok + u };
        w.held -= units;
      }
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
    w = { quote: COST, held: 100n * UNIT, amm: null, sells: [], swaps: [], sellResult: (n) => ({ ok: true, txId: hash(100 + n), status: "success" }), receipts: {} };
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (): AgentDeps => ({ db: db.db, walletClient: {} as AgentWalletClient, config: { agentId: AGENT, agentKey: "unused" }, log: (m) => logs.push(m), chain: fakeOps(w) });
  const run = () => tick(deps());

  /** A vault that bought `units` ACME at `price` (default COST), scanned (withdrawals too), with a Charter. */
  async function setup(o: { units?: bigint; maxTradeAmount?: number; scanned?: boolean; price?: number } = {}) {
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
    await addBuy(10, units, o.price ?? COST);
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

  /** A stored Sold event: `units` raw ACME sold for `ethOut` ETH (what the store scan would add after a sale). */
  async function addSell(block: number, units: bigint, ethOut: number) {
    await db.db.insert(schema.vaultEvents).values({
      vault: A.vault,
      blockNumber: BigInt(block),
      logIndex: 0,
      txHash: hash(`s${block}`),
      kind: "sold",
      args: { caller: AGENT, tokenIn: ACME, amountIn: String(units), ethOut: String(wei(ethOut)), byOwner: false },
    });
  }

  /**
   * An exit card; the exit columns are written with raw SQL (they come with the stage-5 migration). `latchedAt` latches it
   * at that line, with the clear line §3.4 would store in a deep pool: take profit line × 0.995, stop loss the line.
   */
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
      sql`update cards set "exit" = ${JSON.stringify({ leg })}::jsonb, exit_latched = ${o.latchedAt !== undefined}, exit_line_eth = ${o.latchedAt ?? null},
        exit_clear_eth = ${o.latchedAt === undefined ? null : leg === "take_profit" ? o.latchedAt * 0.995 : o.latchedAt}, exit_latch_block = ${o.latchedAt === undefined ? null : 100} where id = ${row!.id}`,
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
    (await db.db.execute(sql`select status, exit_latched, exit_line_eth, exit_clear_eth, exit_latch_block, status_note, updated_at from cards where id = ${id}`)).rows[0] as {
      status: string;
      exit_latched: boolean;
      exit_line_eth: number | null;
      exit_clear_eth: number | null;
      exit_latch_block: string | null;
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

    it("a take profit's own sale doesn't clear its latch (x·y=k pool)", async () => {
      // 5000 ACME / 0.1049 ETH: spot 0.00002098, and 25 ACME quote 0.00002081 a token, just over the 0.0000208 line
      // (the line plus the sale's own impact; slippage 0.79% fits the Charter's 1%).
      await setup();
      w.amm = { eth: 0.1049, tok: 5000 };
      const tp = await addExit("take_profit");
      await run();
      expect(w.sells).toEqual([{ units: 25n * UNIT }]);
      const fired = await exitCols(tp.id);
      expect(fired.exit_latched).toBe(true);
      expect(fired.exit_line_eth).toBeCloseTo(TP_LINE, 12);
      // The sale left spot at 0.00002077 (under the line), so clear = 0.00002077 × 0.995 = 0.00002067.
      expect(fired.exit_clear_eth!).toBeCloseTo(0.000020668, 9);
      expect(Number(fired.exit_latch_block)).toBe(100);
      // The scan stores the sale; the vault now holds 75.
      await addSell(11, 25n * UNIT, 0.000520333);
      expect(w.held).toBe(75n * UNIT);
      // The next sale (18.75 ACME) would get 0.00002063 a token, under the 0.0000208 line: the old quote rule would clear here.
      const next = ammOut(18.75, w.amm!) / 18.75;
      expect(next).toBeLessThan(TP_LINE);
      for (let i = 0; i < 3; i++) {
        await backdate();
        await run();
      }
      expect(w.sells).toHaveLength(1);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
      expect(await lastOutcome(tp.id)).toBe("latched");

      // Others sell: spot 0.0000206, under the stored clear line. The latch clears; nothing sells (under the line).
      w.amm = { eth: 0.1035, tok: 5025 };
      await backdate();
      await run();
      expect((await exitCols(tp.id)).exit_latched).toBe(false);
      expect(w.sells).toHaveLength(1);
      // Others buy back: 18.75 ACME quote 0.00002084, over the line again: one more sale.
      w.amm = { eth: 0.1049, tok: 5000 };
      await backdate();
      await run();
      expect(w.sells).toEqual([{ units: 25n * UNIT }, { units: (75n * UNIT * 25n) / 100n }]);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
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

    describe("orphans (§3.4): an intent with no decision may have been sent", () => {
      const nonces = (n: { latest: number; pending: number; block: bigint }) => {
        const calls: string[] = [];
        const ops: ChainOps = {
          ...fakeOps(w),
          agentNonces: async (agent) => {
            calls.push(agent);
            return n;
          },
        };
        return { ops, calls };
      };
      const orphanRows = async () =>
        (await db.db.select().from(schema.decisions)).filter((d) => d.txId === null && d.txStatus === "NOT_FOUND" && d.event === "evaluated");

      it("orphan keeps the latch without a nonce check", async () => {
        // fakeOps has no agentNonces: nothing can confirm the sale was not sent.
        await setup();
        const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
        await pastTrade(tp.id, 20, null);
        w.quote = 0.000021;
        await run();
        await run();
        expect(await orphanRows()).toHaveLength(1);
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });

      it("orphan confirmed not sent clears, then the card may sell once", async () => {
        await setup();
        const tp = await addExit("take_profit", { latchedAt: TP_LINE });
        await pastTrade(tp.id, 20, null);
        w.quote = 0.000021;
        // Nothing in flight, read at block 100; the vault is scanned to 100; no sold after the latch block (100).
        const { ops, calls } = nonces({ latest: 7, pending: 7, block: 100n });
        await tick({ ...deps(), chain: ops });
        expect(calls).toEqual([AGENT]);
        expect(await orphanRows()).toHaveLength(1);
        expect((await exitCols(tp.id)).exit_latched).toBe(false);
        // The orphan's refusal backs the card off this tick; later it sells, once.
        await backdate(20);
        await tick({ ...deps(), chain: ops });
        expect(w.sells).toEqual([{ units: 25n * UNIT }]);
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });

      it("orphan with a pending agent transaction keeps", async () => {
        await setup();
        const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
        await pastTrade(tp.id, 20, null);
        w.quote = 0.000021;
        await tick({ ...deps(), chain: nonces({ latest: 7, pending: 8, block: 100n }).ops });
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });

      it("orphan younger than 15 minutes, or a scan behind the nonce read, keeps", async () => {
        await setup();
        const tp = await addExit("take_profit", { status: "paused", latchedAt: TP_LINE });
        await pastTrade(tp.id, 10, null);
        w.quote = 0.000021;
        await tick({ ...deps(), chain: nonces({ latest: 7, pending: 7, block: 100n }).ops });
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
        await backdate(10);
        // 20 minutes old now, but the nonces were read at block 101 and the vault is scanned only to 100.
        await tick({ ...deps(), chain: nonces({ latest: 7, pending: 7, block: 101n }).ops });
        expect((await exitCols(tp.id)).exit_latched).toBe(true);
      });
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

    it("crash after send: past the orphan window and the cooldown, with the sale stored, 0 more sells", async () => {
      await setup();
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      const crash = fakeOps(w);
      crash.sell = async (_c, _a, [, units]) => {
        w.sells.push({ units });
        throw new LockLost("lock lost");
      };
      await expect(tick({ ...deps(), chain: crash })).rejects.toBeInstanceOf(LockLost);
      expect(w.sells).toHaveLength(1);
      expect(Number((await exitCols(tp.id)).exit_latch_block)).toBe(100);
      // The sale was mined at block 101; the scan stored it; the vault holds 75. The quote stays over the line.
      await addSell(101, 25n * UNIT, 0.000525);
      await db.db.execute(sql`update vault_scans set last_block = 101 where vault = ${A.vault}`);
      w.held = 75n * UNIT;
      const ops: ChainOps = { ...fakeOps(w), agentNonces: async () => ({ latest: 8, pending: 8, block: 101n }) };
      // Past ORPHAN_MIN_AGE_MS (2 min), the 15-minute wait and the cooldown, three times over.
      for (let i = 0; i < 3; i++) {
        await backdate(20);
        await tick({ ...deps(), chain: ops });
      }
      const orphan = (await db.db.select().from(schema.decisions)).filter((d) => d.txStatus === "NOT_FOUND" && d.txId === null);
      expect(orphan).toHaveLength(1);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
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

    it("a sold-out stop loss clears on spot, not a one-token quote (AMM)", async () => {
      // Like the real pools: a token worth 0.5 ETH, a pool far under 1 whole token deep (0.4), a holding of 0.001 token.
      // Bought at 0.5, so the stop line is 0.47.
      const LINE = 0.5 * 0.94;
      await setup({ units: UNIT / 1000n, price: 0.5 });
      w.held = UNIT / 1000n;
      w.amm = { eth: 0.184, tok: 0.4 };
      const dip = await addDipBuy();
      const stop = await addExit("stop_loss", { sellPct: 100 });
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: 0.55, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * MIN) });
      // Spot 0.46; the whole 0.001 token quotes 0.4575 a token (slippage 0.55%), under the line: it sells all of it.
      await run();
      expect(w.sells).toEqual([{ units: UNIT / 1000n }]);
      expect(w.held).toBe(0n);
      expect((await exitCols(stop.id)).exit_line_eth).toBeCloseTo(LINE, 12);
      await addSell(11, UNIT / 1000n, 0.000457);
      // Next tick: nothing left, so it pauses itself and keeps the latch; the dip buy is held.
      await backdate();
      await run();
      let c = await exitCols(stop.id);
      expect(c.status).toBe("paused");
      expect(c.status_note).toBe("Paused: you hold no ACME now.");
      expect(c.exit_latched).toBe(true);
      expect(await lastOutcome(dip.id)).toBe("stop_loss_hold");
      expect(w.swaps).toEqual([]);
      // Others buy: spot 0.5, above the stored 0.47 line. A one-token probe would quote 0.143 a token, far under it.
      w.amm = { eth: 0.2, tok: 0.4 };
      expect(ammOut(1, w.amm) / 1).toBeLessThan(LINE);
      await backdate();
      await run();
      c = await exitCols(stop.id);
      expect(c.exit_latched).toBe(false);
      expect(c.status).toBe("paused");
      // The dip buy (0.55 → 0.5 in its window) runs.
      expect(w.swaps).toHaveLength(1);
      expect(await lastOutcome(dip.id)).toBe("trigger");
      expect(w.sells).toHaveLength(1);
    });

    it("an owner-paused latched stop loss holds no buys; a worker-paused one does", async () => {
      await setup();
      const dip = await addDipBuy();
      const stop = await addExit("stop_loss", { status: "paused", latchedAt: SL_LINE });
      await db.db.execute(sql`update cards set status_note = 'Paused: you hold no ACME now.' where id = ${stop.id}`);
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: COST, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * MIN) });
      // Under the stored stop line, so the latch stays; a 7.5% dip for the buy card.
      w.quote = 0.0000185;
      // Paused by the worker (a note): the buy is held.
      await run();
      expect(w.swaps).toEqual([]);
      expect(await lastOutcome(dip.id)).toBe("stop_loss_hold");
      // Paused by the owner (note null, §4.4): the latch is kept but the buy goes.
      await db.db.execute(sql`update cards set status_note = null where id = ${stop.id}`);
      await backdate();
      await run();
      expect(w.swaps).toHaveLength(1);
      expect(await lastOutcome(dip.id)).toBe("trigger");
      const c = await exitCols(stop.id);
      expect(c.status).toBe("paused");
      expect(c.exit_latched).toBe(true);
      expect(w.sells).toEqual([]);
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

    it("dust is sold only when the whole balance fits the slippage cap (AMM)", async () => {
      // 3 ACME, pool 400 ACME / 0.00848 ETH (spot 0.0000212). 25% is under F, so the floor raise gives
      // ceil(0.00005 / (3 × 0.0000212) × 100) = 79% (2.37 ACME, slippage 0.89%). The 0.63 left is dust, but the whole 3 would
      // slip 1.04%, over the Charter's 1% (maxSellUnits 2.84): it sells 2.37, not 3.
      await setup({ units: 3n * UNIT });
      w.held = 3n * UNIT;
      w.amm = { eth: 0.00848, tok: 400 };
      const tp = await addExit("take_profit");
      await run();
      expect(w.sells).toEqual([{ units: (3n * UNIT * 79n) / 100n }]);
      expect((await exitCols(tp.id)).exit_latched).toBe(true);
    });

    it("whole holding under F pauses with the note", async () => {
      // 2 ACME at 0.000021 = 0.000042 ETH: even 100% is under 0.00005.
      await setup({ units: 2n * UNIT });
      w.held = 2n * UNIT;
      const tp = await addExit("take_profit");
      w.quote = 0.000021;
      await run();
      expect(w.sells).toEqual([]);
      const c = await exitCols(tp.id);
      expect(c.status).toBe("paused");
      expect(c.status_note).toBe("Paused: your whole ACME holding is worth 0.000042 ETH, under the 0.00005 ETH least Alter trades.");
      expect(await lastOutcome(tp.id)).toBe("exit_paused");
    });

    it("a floor-raised stop loss that gaps 10% past its line sells the smallest share over F (50%), not a pause", async () => {
      // 6 ACME; the plan raised the stop loss share to 45% at the 0.0000188 line (45% × 6 × 0.0000188 = 0.0000508).
      await setup({ units: 6n * UNIT });
      w.held = 6n * UNIT;
      const sl = await addExit("stop_loss", { sellPct: 45 });
      // A gap to 0.00001692: 45% is now 0.0000457 ETH, under F. ceil(0.00005 / (6 × 0.00001692) × 100) = 50 → 3 ACME.
      w.quote = SL_LINE * 0.9;
      await run();
      expect(w.sells).toEqual([{ units: 3n * UNIT }]);
      const c = await exitCols(sl.id);
      expect(c.status).toBe("armed");
      expect(c.exit_latched).toBe(true);
      expect(c.status_note).toBeNull();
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

    it("a vault with no card is backfilled too", async () => {
      await setup({ scanned: false });
      const reads: [bigint, bigint][] = [];
      const ops: ChainOps = {
        ...fakeOps(w),
        readWithdrawn: async (_vault, from, to) => {
          reads.push([from, to]);
          return [];
        },
      };
      await tick({ ...deps(), chain: ops });
      expect(reads).toEqual([[1n, 100n]]);
      const scan = (await db.db.execute(sql`select withdrawn_scanned from vault_scans where vault = ${A.vault}`)).rows[0] as { withdrawn_scanned: boolean };
      expect(scan.withdrawn_scanned).toBe(true);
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
      expect(await exitCols(old!.id)).toMatchObject({ exit_latched: false, exit_line_eth: null, exit_clear_eth: null, exit_latch_block: null, status_note: null });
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
