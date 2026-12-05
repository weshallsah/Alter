import type { Address, PoolState, WalletState } from "@alter/chain";
import { HcsMessageSchema, type HcsMessage } from "@alter/core";
import { createDb, createTestDatabase, schema, type TestDatabase } from "@alter/db";
import type { Client } from "@hashgraph/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tick, type AgentDeps, type ChainOps } from "./agent.js";
import { encodeHcsMessage } from "./hcs.js";

const SAUCE = "0.0.1183558";
const SAUCE_ADDR = "0x0000000000000000000000000000000000120f46" as Address;
const OTHER = "0.0.2222222";
const A = { owner: "0.0.1001", vault: "0x00000000000000000000000000000000000a0001" as Address };
const B = { owner: "0.0.2002", vault: "0x00000000000000000000000000000000000b0002" as Address };
const PRICE = 0.0202;

interface Calls {
  readWallet: Address[];
  swaps: { wallet: Address; amountIn: bigint }[];
  schedules: { wallet: Address; ownerId: string }[];
  deleted: string[];
  hcs: HcsMessage[];
}

function wallet(address: Address, over: Partial<WalletState> = {}): WalletState {
  return {
    address,
    contractId: "0.0.1",
    owner: address,
    agent: address,
    paused: false,
    perTradeLimit: 200_000_000n,
    dailyCap: 1_000_000_000n,
    spentToday: 0n,
    balance: 10_000_000_000n,
    tokens: [],
    ...over,
  };
}

const pool = (): PoolState => ({
  token: { tokenId: SAUCE, address: SAUCE_ADDR, symbol: "SAUCE", decimals: 6 },
  pair: "0x00000000000000000000000000000000000ffff1",
  reserveHbar: 1n,
  reserveToken: 1n,
  priceHbar: PRICE,
});

function fakeChain(wallets: Map<string, WalletState | Error>, schedules: Record<string, { executedAt: string | null; result: string | null; gone: null | "deleted" | "expired" }> = {}) {
  const calls: Calls = { readWallet: [], swaps: [], schedules: [], deleted: [], hcs: [] };
  let seq = 0;
  let sched = 0;
  const ops: ChainOps = {
    async readWallet(address) {
      calls.readWallet.push(address);
      const w = wallets.get(address);
      if (!w) throw new Error(`no fake wallet ${address}`);
      if (w instanceof Error) throw w;
      return w;
    },
    getPool: async () => pool(),
    // Quote equals spot: no slippage.
    quoteHbarToToken: async (tinybar) => BigInt(Math.floor((Number(tinybar) / 1e8 / PRICE) * 1e6)),
    async swap(_client, address, [, amountIn]) {
      calls.swaps.push({ wallet: address, amountIn });
      return { ok: true, txId: `0.0.9@${calls.swaps.length}.0`, status: "SUCCESS" };
    },
    async createOwnerSwapSchedule(_client, s) {
      calls.schedules.push({ wallet: s.wallet, ownerId: s.ownerId });
      sched++;
      return { scheduleId: `0.0.70${sched}`, txId: `0.0.9@7${sched}.0` };
    },
    async getScheduleExecution(id) {
      return schedules[id] ?? { executedAt: null, result: null, gone: null };
    },
    async deleteSchedule(_client, id) {
      calls.deleted.push(id);
    },
    async submitHcs(_client, _topic, message) {
      encodeHcsMessage(message);
      calls.hcs.push(HcsMessageSchema.parse(message));
      return ++seq;
    },
  };
  return { ops, calls };
}

describe("worker tick with per-user vaults", () => {
  let db: TestDatabase;
  let logs: string[];

  beforeEach(async () => {
    db = await createTestDatabase();
    logs = [];
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (chain: ChainOps): AgentDeps => ({
    db: db.db,
    client: {} as Client,
    config: { agentId: "0.0.500", agentKey: "unused", topicId: "0.0.600" },
    log: (m) => logs.push(m),
    chain,
  });

  async function addVault(o: { owner: string; vault: Address }) {
    await db.db.insert(schema.vaults).values({ ownerAccountId: o.owner, ownerEvm: o.vault, contractId: "0.0.1", address: o.vault, deployTx: "0x1" });
  }

  async function addCharter(owner: string, maxTradeAmount: number, version = 1) {
    await db.db.insert(schema.charters).values({
      ownerAccountId: owner,
      version,
      hash: `charter-${owner}-v${version}`,
      statement: "test",
      allowedTokens: [SAUCE],
      bannedTokens: [],
      maxTradeAmount,
      dailyCapAmount: 10,
      maxSlippageBps: 100,
    });
  }

  async function addCard(owner: string, status: "armed" | "pending_allow" | "paused" = "armed", tokenOut = SAUCE) {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: owner,
        sourceText: `card of ${owner}`,
        conditions: { priceChangePct: 0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
        action: { tokenOut, sizeAmount: 1 },
        status,
      })
      .returning();
    return row!;
  }

  async function seedRise() {
    // One older price in the window; the tick adds the current pool price (+1%).
    for (const tokenId of [SAUCE, OTHER]) {
      await db.db.insert(schema.pricePoints).values({ tokenId, price: 0.02, reserveHbar: "1", reserveToken: "1", at: new Date(Date.now() - 2 * 60_000) });
    }
  }

  async function decisionsByCard() {
    const rows = await db.db
      .select({ cardId: schema.intents.cardId, verdict: schema.decisions.verdict, failedCheck: schema.decisions.failedCheck, charterHash: schema.decisions.charterHash, checks: schema.decisions.checks, txId: schema.decisions.txId })
      .from(schema.decisions)
      .innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id));
    return new Map(rows.map((r) => [r.cardId, r]));
  }

  it("runs each owner's card against its own vault and its own charter", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 0.5); // B's card (1 HBAR) is above B's per-trade limit
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    expect(calls.readWallet.sort()).toEqual([A.vault, B.vault].sort());
    const byCard = await decisionsByCard();
    expect(byCard.get(cardA.id)).toMatchObject({ verdict: "allow", charterHash: `charter-${A.owner}-v1`, txId: "0.0.9@1.0" });
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "ask", failedCheck: "per_trade_limit", charterHash: `charter-${B.owner}-v1` });

    expect(calls.swaps).toEqual([{ wallet: A.vault, amountIn: 100_000_000n }]);
    expect(calls.schedules).toEqual([{ wallet: B.vault, ownerId: B.owner }]);
    const approvals = await db.db.select().from(schema.approvals);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ ownerAccountId: B.owner, scheduleId: "0.0.701" });

    const charterMsgs = calls.hcs.filter((m) => m.type === "charter");
    expect(charterMsgs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ owner: A.owner, vault: A.vault, charterHash: `charter-${A.owner}-v1` }),
        expect.objectContaining({ owner: B.owner, vault: B.vault, charterHash: `charter-${B.owner}-v1` }),
      ]),
    );
    const decisionMsgs = calls.hcs.filter((m) => m.type === "decision");
    expect(decisionMsgs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cardId: cardA.id, owner: A.owner, vault: A.vault, verdict: "allow" }),
        expect.objectContaining({ cardId: cardB.id, owner: B.owner, vault: B.vault, verdict: "ask" }),
      ]),
    );
    expect(decisionMsgs).toHaveLength(2);
  });

  it("closes an ask at once when its schedule cannot be created", async () => {
    await addVault(B);
    await addCharter(B.owner, 0.5);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[B.vault, wallet(B.vault)]]));
    ops.createOwnerSwapSchedule = async () => {
      throw new Error("INSUFFICIENT_PAYER_BALANCE");
    };

    await tick(deps(ops));

    const [approval] = await db.db.select().from(schema.approvals);
    expect(approval).toMatchObject({ ownerAccountId: B.owner, scheduleId: null, status: "rejected" });
    expect(approval.note).toMatch(/could not be created/);
    expect(approval.decidedAt).not.toBeNull();
    expect(calls.deleted).toEqual([]);
    await tick(deps(ops)); // owner answers are logged at the start of the next tick
    expect(calls.deleted).toEqual([]);
    const rejected = calls.hcs.filter((m) => m.type === "decision" && m.cardId === cardB.id && m.event === "rejected");
    expect(rejected).toHaveLength(1);
  });

  it("uses each vault's own balance and spend for its cards", async () => {
    const C = { owner: "0.0.3003", vault: "0x00000000000000000000000000000000000c0003" as Address };
    for (const o of [A, B, C]) {
      await addVault(o);
      await addCharter(o.owner, 2);
    }
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    const cardC = await addCard(C.owner);
    await seedRise();
    const { ops, calls } = fakeChain(
      new Map([
        [A.vault, wallet(A.vault)],
        // B already spent 9.5 of its 10 HBAR today.
        [B.vault, wallet(B.vault, { spentToday: 950_000_000n })],
        // C is almost all SAUCE already: over the card's 60% exposure.
        [C.vault, wallet(C.vault, { balance: 100_000_000n, tokens: [{ tokenId: SAUCE, balance: 5_000_000_000n }] })],
      ]),
    );

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.get(cardA.id)).toMatchObject({ verdict: "allow" });
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "refuse", failedCheck: "daily_cap" });
    expect(JSON.stringify(byCard.get(cardB.id)!.checks)).toContain("9.5 HBAR spent today");
    expect(byCard.has(cardC.id)).toBe(false);
    expect(calls.swaps.map((s) => s.wallet)).toEqual([A.vault]);
  });

  it("backs off a card refused again and again, per card and vault, not for everyone", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 2);
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    // Card A was refused for the daily cap three times in a row, five minutes ago: it waits 2 x 2^3 = 16 minutes.
    const past = new Date(Date.now() - 5 * 60_000);
    for (let n = 0; n < 3; n++) {
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: cardA.id, tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 1, expectedSlippageBps: 1, hash: `past-${n}`, reason: "r", createdAt: past })
        .returning();
      await db.db
        .insert(schema.decisions)
        .values({ intentId: intent!.id, verdict: "refuse", failedCheck: "daily_cap", checks: [], charterHash: "h", explanation: "e", createdAt: past });
    }
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    const rows = await db.db
      .select({ cardId: schema.intents.cardId, verdict: schema.decisions.verdict })
      .from(schema.decisions)
      .innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id));
    expect(rows.filter((r) => r.cardId === cardA.id)).toHaveLength(3);
    expect(rows.filter((r) => r.cardId === cardB.id)).toEqual([{ cardId: cardB.id, verdict: "allow" }]);
    expect(calls.swaps).toEqual([{ wallet: B.vault, amountIn: 100_000_000n }]);
  });

  it("keeps going when one owner's vault read fails", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 2);
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map<string, WalletState | Error>([[A.vault, new Error("mirror 503")], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.has(cardA.id)).toBe(false);
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "allow" });
    expect(calls.swaps).toEqual([{ wallet: B.vault, amountIn: 100_000_000n }]);
    const [status] = await db.db.select().from(schema.workerStatus);
    expect(status!.detail).toMatchObject({ lastError: "mirror 503", vaults: 1 });
    expect(logs.some((l) => l.includes(`vault ${A.vault} of ${A.owner} failed`))).toBe(true);
  });

  it("skips owners without a vault and never trades non-armed cards", async () => {
    const NOVAULT = "0.0.4004";
    await addVault(A);
    await addCharter(A.owner, 2);
    await addCharter(NOVAULT, 2);
    const pending = await addCard(A.owner, "pending_allow", OTHER);
    const paused = await addCard(A.owner, "paused", OTHER);
    const orphan = await addCard(NOVAULT);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

    await tick(deps(ops));

    // A has no armed card, so its vault is not read either.
    expect(calls.readWallet).toEqual([]);
    expect(calls.swaps).toEqual([]);
    const byCard = await decisionsByCard();
    for (const c of [pending, paused, orphan]) expect(byCard.has(c.id)).toBe(false);
    const [status] = await db.db.select().from(schema.workerStatus);
    expect(status!.detail).toMatchObject({ ownersWithoutVault: [NOVAULT], armedCards: 1, vaults: 0 });
    expect(logs.some((l) => l.startsWith("warning:") && l.includes(NOVAULT))).toBe(true);

    // Arming A's card later makes it trade from A's vault.
    await db.db.update(schema.cards).set({ status: "armed" }).where(eq(schema.cards.id, pending.id));
    await tick(deps(ops));
    expect(calls.readWallet).toEqual([A.vault]);
    expect((await decisionsByCard()).get(pending.id)).toMatchObject({ verdict: "refuse", failedCheck: "token_allowlisted" });
  });

  it("lets only one of two concurrent workers run a tick", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    await addCard(A.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const swap = ops.swap;
    ops.swap = async (...args) => {
      const out = await swap(...args);
      await gate;
      return out;
    };
    // The second worker is another process: its own pool, same database.
    const other = createDb(db.url);
    try {
      const first = tick(deps(ops));
      await vi.waitFor(() => expect(calls.swaps).toHaveLength(1));
      const second = await tick({ ...deps(ops), db: other.db });
      expect(second).toMatchObject({ skipped: true, vaultsRead: 0 });
      release();
      expect(await first).toMatchObject({ vaultsRead: 1 });
      expect(calls.swaps).toHaveLength(1);
      // The lock is freed after the tick, so the other worker can take over.
      expect((await tick({ ...deps(ops), db: other.db })).skipped).toBeUndefined();
    } finally {
      release();
      await other.close();
    }
  });

  it("stores the intent before the trade is sent and tags the trade with it", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    const card = await addCard(A.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    const seen: { memo?: string; intents: string[]; decisions: number }[] = [];
    const swap = ops.swap;
    ops.swap = async (client, address, args, memo) => {
      const stored = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, card.id));
      seen.push({ memo, intents: stored.map((i) => i.id), decisions: (await db.db.select().from(schema.decisions)).length });
      return swap(client, address, args, memo);
    };

    await tick(deps(ops));

    expect(calls.swaps).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.intents).toHaveLength(1);
    expect(seen[0]!.decisions).toBe(0);
    expect(seen[0]!.memo).toBe(`alter intent ${seen[0]!.intents[0]}`);
    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "allow", txId: "0.0.9@1.0" });
  });

  it("keeps a card in cooldown after a crash left its intent without a decision", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    const card = await addCard(A.owner);
    await seedRise();
    // What a worker that died after sending the swap leaves behind.
    await db.db
      .insert(schema.intents)
      .values({ cardId: card.id, tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 1, expectedSlippageBps: 1, hash: "crashed", reason: "r", createdAt: new Date(Date.now() - 60_000) });
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

    await tick(deps(ops));

    expect(calls.swaps).toEqual([]);
    expect(await db.db.select().from(schema.intents)).toHaveLength(1);
  });

  it("stores the txId of a trade whose receipt timed out, with an unknown status", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    const card = await addCard(A.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    ops.swap = async () => ({ ok: false, txId: "0.0.9@5.0", status: "UNKNOWN", error: "timeout" });

    await tick(deps(ops));

    const [row] = await db.db.select().from(schema.decisions);
    expect(row).toMatchObject({ verdict: "allow", txId: "0.0.9@5.0", txStatus: "UNKNOWN" });
    expect(row!.explanation).toMatch(/sent as 0\.0\.9@5\.0.*may or may not have gone through/);
    const logged = calls.hcs.find((m) => m.type === "decision" && m.cardId === card.id);
    expect(logged).toMatchObject({ txId: "0.0.9@5.0" });
  });

  it("closes a signed ask whose schedule expired before it ran and logs it once", async () => {
    await addVault(B);
    await addCharter(B.owner, 0.5);
    const cardB = await addCard(B.owner);
    await seedRise();
    const wallets = new Map([[B.vault, wallet(B.vault)]]);
    await tick(deps(fakeChain(wallets).ops));
    const [ask] = await db.db.select().from(schema.approvals);
    // What the API stores when the owner signs in the dashboard.
    await db.db
      .update(schema.approvals)
      .set({ status: "approved", txId: "0.0.9101@1.2", txStatus: "SIGNED_NOT_YET_EXECUTED", note: "ok", decidedAt: new Date() })
      .where(eq(schema.approvals.id, ask!.id));

    const later = fakeChain(wallets, { [ask!.scheduleId!]: { executedAt: null, result: null, gone: "expired" } });
    await tick(deps(later.ops));
    await tick(deps(later.ops));

    const [closed] = await db.db.select().from(schema.approvals);
    expect(closed).toMatchObject({ status: "approved", txStatus: "SCHEDULE_EXPIRED" });
    expect(closed!.note).toMatch(/expired before it ran.*Your note: ok/);
    expect(closed!.loggedAt).not.toBeNull();
    const answers = later.calls.hcs.filter((m) => m.type === "decision" && m.cardId === cardB.id && m.event);
    expect(answers).toEqual([expect.objectContaining({ event: "approved", txId: "0.0.9101@1.2" })]);
    expect(later.calls.deleted).toEqual([]);
    const logged = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "approved"));
    expect(logged).toHaveLength(1);
    expect(logged[0]!.explanation).toMatch(/schedule is gone \(expired\).*nothing was bought/);
  });

  it("neither trades nor asks for a vault whose agent was revoked, and says so", async () => {
    const ZERO = "0x0000000000000000000000000000000000000000" as Address;
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 0.5); // would be an ask
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, { agent: ZERO })], [B.vault, wallet(B.vault, { agent: ZERO })]]));

    await tick(deps(ops));

    expect(calls.swaps).toEqual([]);
    expect(calls.schedules).toEqual([]);
    expect(await db.db.select().from(schema.approvals)).toEqual([]);
    const byCard = await decisionsByCard();
    for (const id of [cardA.id, cardB.id]) {
      expect(byCard.get(id)).toMatchObject({ verdict: "refuse", failedCheck: "paused" });
      expect(JSON.stringify(byCard.get(id)!.checks)).toContain("You revoked the agent's key");
    }
    const refused = calls.hcs.filter((m) => m.type === "decision");
    expect(refused).toHaveLength(2);
    expect(refused.every((m) => m.type === "decision" && m.verdict === "refuse" && m.failedCheck === "paused")).toBe(true);
  });

  it("refuses a revoked agent at most once per dip", async () => {
    const ZERO = "0x0000000000000000000000000000000000000000" as Address;
    for (const o of [A, B]) {
      await addVault(o);
      await addCharter(o.owner, 2);
    }
    await seedRise();
    // No cooldown, so only the backoff (2 minutes after one refusal) and the 5-minute window apply.
    const refusedCard = async (owner: string, minutesAgo: number) => {
      const [card] = await db.db
        .insert(schema.cards)
        .values({
          ownerAccountId: owner,
          sourceText: `refused ${minutesAgo} min ago`,
          conditions: { priceChangePct: 0.5, windowMin: 5, minMinutesSinceLastTrade: 0, maxExposurePct: 60 },
          action: { tokenOut: SAUCE, sizeAmount: 1 },
          status: "armed",
        })
        .returning();
      const at = new Date(Date.now() - minutesAgo * 60_000);
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 1, expectedSlippageBps: 1, hash: `r${minutesAgo}`, reason: "r", createdAt: at })
        .returning();
      await db.db
        .insert(schema.decisions)
        .values({ intentId: intent!.id, verdict: "refuse", failedCheck: "paused", checks: [], charterHash: "h", explanation: "e", createdAt: at });
      return card!;
    };
    const sameDip = await refusedCard(A.owner, 3);
    const newDip = await refusedCard(B.owner, 6);
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, { agent: ZERO })], [B.vault, wallet(B.vault, { agent: ZERO })]]));

    await tick(deps(ops));

    const rows = await db.db
      .select({ cardId: schema.intents.cardId })
      .from(schema.decisions)
      .innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id));
    expect(rows.filter((r) => r.cardId === sameDip.id)).toHaveLength(1);
    expect(rows.filter((r) => r.cardId === newDip.id)).toHaveLength(2);
    expect(calls.swaps).toEqual([]);
    expect(calls.hcs.filter((m) => m.type === "decision")).toEqual([expect.objectContaining({ cardId: newDip.id, verdict: "refuse", failedCheck: "paused" })]);
  });

  it("reconciles each owner's asks from the mirror node and logs them with owner and vault", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.5);
    await addCharter(B.owner, 0.5);
    await addCard(A.owner);
    await addCard(B.owner);
    await seedRise();
    const wallets = new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]);
    const first = fakeChain(wallets);
    await tick(deps(first.ops));

    const asks = await db.db.select().from(schema.approvals);
    const askA = asks.find((a) => a.ownerAccountId === A.owner)!;
    const askB = asks.find((a) => a.ownerAccountId === B.owner)!;
    expect(askA.scheduleId).not.toBe(askB.scheduleId);
    const scheduleOf = Object.fromEntries(first.calls.schedules.map((s, i) => [s.ownerId, `0.0.70${i + 1}`]));
    expect(askA.scheduleId).toBe(scheduleOf[A.owner]);
    expect(askB.scheduleId).toBe(scheduleOf[B.owner]);

    // B signed its schedule in a wallet; A rejected in the dashboard.
    await db.db.update(schema.approvals).set({ status: "rejected", decidedAt: new Date() }).where(eq(schema.approvals.id, askA.id));
    const second = fakeChain(wallets, { [askB.scheduleId!]: { executedAt: "1700000000.000000001", result: "SUCCESS", gone: null } });
    await tick(deps(second.ops));

    const after = new Map((await db.db.select().from(schema.approvals)).map((a) => [a.id, a]));
    expect(after.get(askB.id)).toMatchObject({ status: "approved", txStatus: "SUCCESS" });
    expect(after.get(askA.id)!.loggedAt).not.toBeNull();
    expect(after.get(askB.id)!.loggedAt).not.toBeNull();
    expect(second.calls.deleted).toEqual([askA.scheduleId]);
    const answers = second.calls.hcs.filter((m) => m.type === "decision" && m.event);
    expect(answers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "rejected", owner: A.owner, vault: A.vault }),
        expect.objectContaining({ event: "approved", owner: B.owner, vault: B.vault }),
      ]),
    );
    expect(answers).toHaveLength(2);
  });
});
