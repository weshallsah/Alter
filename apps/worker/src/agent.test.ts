import type { Address, PoolState, WalletState } from "@alter/chain";
import { HcsMessageSchema, type HcsMessage } from "@alter/core";
import { createDb, createTestDatabase, schema, type TestDatabase } from "@alter/db";
import type { Client } from "@hashgraph/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LockLost, TICK_LOCK_KEY, tick, type AgentDeps, type ChainOps } from "./agent.js";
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
  /** Side and vault-call amount of each schedule, in the order made. */
  asks: { side: "buy" | "sell"; amountIn: bigint; minOut: bigint }[];
  sells: { wallet: Address; units: bigint; minOut: bigint }[];
  deleted: string[];
  hcs: HcsMessage[];
  versionReads: Address[];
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

function fakeChain(
  wallets: Map<string, WalletState | Error>,
  schedules: Record<string, { executedAt: string | null; result: string | null; gone: null | "deleted" | "expired" }> = {},
  versions: Record<string, number> = {},
) {
  const calls: Calls = { readWallet: [], swaps: [], sells: [], schedules: [], asks: [], deleted: [], hcs: [], versionReads: [] };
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
    quoteTokenToHbar: async (units) => BigInt(Math.floor((Number(units) / 1e6) * PRICE * 1e8)),
    async swap(_client, address, [, amountIn]) {
      calls.swaps.push({ wallet: address, amountIn });
      return { ok: true, txId: `0.0.9@${calls.swaps.length}.0`, status: "SUCCESS" };
    },
    async sell(_client, address, [, units, minOut]) {
      calls.sells.push({ wallet: address, units, minOut });
      return { ok: true, txId: `0.0.9@${100 + calls.sells.length}.0`, status: "SUCCESS" };
    },
    async vaultVersion(address) {
      calls.versionReads.push(address);
      return versions[address] ?? 2;
    },
    async createOwnerSwapSchedule(_client, s) {
      calls.schedules.push({ wallet: s.wallet, ownerId: s.ownerId });
      calls.asks.push({ side: s.side ?? "buy", amountIn: s.amountInTinybar, minOut: s.minAmountOut });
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
    getTransactionResult: async () => null,
    findTransactionByMemo: async () => null,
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

  async function addCharter(owner: string, maxTradeAmount: number, version = 1, createdAt = new Date()) {
    await db.db.insert(schema.charters).values({
      createdAt,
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

  async function addCard(owner: string, status: "armed" | "pending_allow" | "paused" = "armed", tokenOut = SAUCE, priceChangePct = 0.5) {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: owner,
        sourceText: `card of ${owner}`,
        conditions: { priceChangePct, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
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

  it("lets one of an owner's cards on a token buy per move: the deepest trigger, then a gap for all of them", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 2);
    // Both of A's SAUCE cards match the +1% move; the older one has the shallower trigger.
    const shallow = await addCard(A.owner, "armed", SAUCE, 0.5);
    const deep = await addCard(A.owner, "armed", SAUCE, 0.8);
    const other = await addCard(B.owner, "armed", SAUCE, 0.5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.get(deep.id)).toMatchObject({ verdict: "allow" });
    expect(byCard.has(shallow.id)).toBe(false);
    // Another owner's card on the same token is not held back.
    expect(byCard.get(other.id)).toMatchObject({ verdict: "allow" });
    expect(calls.swaps.map((s) => s.wallet).sort()).toEqual([A.vault, B.vault].sort());
    const outcomes = async (cardId: string) =>
      (await db.db.select().from(schema.agentEvents).where(eq(schema.agentEvents.cardId, cardId)).orderBy(schema.agentEvents.id))
        .filter((e) => e.kind === "card_eval")
        .map((e) => (e.detail as { outcome: string }).outcome);
    expect(await outcomes(shallow.id)).toEqual(["token_busy"]);

    // Next tick, still inside the move: the shallow card never traded, but SAUCE just did, so it waits too.
    await tick(deps(ops));
    expect(calls.swaps).toHaveLength(2);
    expect((await outcomes(shallow.id)).at(-1)).toBe("trade_gap");
    expect((await outcomes(deep.id)).at(-1)).toBe("trade_gap");
  });

  async function addSellCard(owner: string, sellPct: number, floor = 0) {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: owner,
        sourceText: `sell card of ${owner}`,
        conditions: { priceChangePct: 0.5, windowMin: 5, minMinutesSinceLastTrade: 5, maxExposurePct: floor },
        action: { side: "sell", tokenOut: SAUCE, sellPct },
        status: "armed",
      })
      .returning();
    return row!;
  }
  // 1000 SAUCE at 0.0202 HBAR is 20.2 HBAR of a 120.2 HBAR vault.
  const holding = { balance: 10_000_000_000n, tokens: [{ tokenId: SAUCE, balance: 1_000_000_000n }] };

  it("sells a share of the holding after a rise, held to the same HBAR limits", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    const card = await addSellCard(A.owner, 5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, holding)]]));

    await tick(deps(ops));

    // 5% of 1000 SAUCE = 50 SAUCE, about 1.01 HBAR: under the 2 HBAR limit, so the agent sells.
    expect(calls.sells).toEqual([{ wallet: A.vault, units: 50_000_000n, minOut: 99_990_000n }]);
    expect(calls.swaps).toEqual([]);
    const [intent] = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, card.id));
    expect(intent).toMatchObject({ side: "sell", tokenOut: SAUCE, amountIn: 1.01, tokenAmount: 50 });
    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "allow", txId: "0.0.9@101.0" });
    const msg = calls.hcs.find((m) => m.type === "decision" && m.cardId === card.id);
    expect(msg).toBeDefined();
  });

  it("asks the owner to sign a sale over the per-trade limit, as ownerSell with the token amount", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.5);
    const card = await addSellCard(A.owner, 5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, holding)]]));

    await tick(deps(ops));

    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "ask", failedCheck: "per_trade_limit" });
    expect(calls.asks).toEqual([{ side: "sell", amountIn: 50_000_000n, minOut: 99_990_000n }]);
    expect(calls.sells).toEqual([]);
  });

  it("skips a sale too small to be worth the fee, and a vault that cannot sell, reading its version once", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 2);
    await addCharter(B.owner, 2);
    const tiny = await addSellCard(A.owner, 1); // 10 SAUCE, about 0.2 HBAR
    const old1 = await addSellCard(B.owner, 5);
    const old2 = await addSellCard(B.owner, 10);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, holding)], [B.vault, wallet(B.vault, holding)]]), {}, { [B.vault]: 1 });

    await tick(deps(ops));

    expect(calls.sells).toEqual([]);
    expect(await db.db.select().from(schema.intents)).toEqual([]);
    const last = async (cardId: string) =>
      (await db.db.select().from(schema.agentEvents).where(eq(schema.agentEvents.cardId, cardId)).orderBy(schema.agentEvents.id))
        .filter((e) => e.kind === "card_eval")
        .map((e) => (e.detail as { outcome: string }).outcome)
        .at(-1);
    expect(await last(tiny.id)).toBe("too_small");
    expect(await last(old1.id)).toBe("vault_cannot_sell");
    expect(await last(old2.id)).toBe("vault_cannot_sell");
    expect(calls.versionReads.filter((v) => v === B.vault)).toHaveLength(1);
  });

  it("never sells with nothing held", async () => {
    await addVault(A);
    await addCharter(A.owner, 2);
    await addSellCard(A.owner, 50);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    await tick(deps(ops));
    expect(calls.sells).toEqual([]);
    expect(calls.versionReads).toEqual([]);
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
    expect(approval!.note).toMatch(/could not be created/);
    expect(approval!.decidedAt).not.toBeNull();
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
        .values({ intentId: intent!.id, verdict: "refuse", failedCheck: "paused", checks: [], charterHash: "h", explanation: "e", hcsSequence: 1, createdAt: at });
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
  describe("reliability", () => {
    async function askOf(owner: string) {
      const [a] = await db.db.select().from(schema.approvals).where(eq(schema.approvals.ownerAccountId, owner));
      return a!;
    }

    async function pastTrade(cardId: string, minutesAgo: number) {
      const at = new Date(Date.now() - minutesAgo * 60_000);
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId, tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 1, expectedSlippageBps: 1, hash: `done-${minutesAgo}`, reason: "r", createdAt: at })
        .returning();
      await db.db.insert(schema.decisions).values({
        intentId: intent!.id,
        verdict: "allow",
        checks: [],
        charterHash: "h",
        explanation: "e",
        txId: "0.0.9@1.0",
        txStatus: "SUCCESS",
        hcsSequence: 1,
        createdAt: at,
      });
    }

    it("makes no decision under a Charter that is not on HCS yet", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      await addCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      ops.submitHcs = async () => {
        throw new Error("BUSY");
      };

      await tick(deps(ops));

      expect(calls.swaps).toEqual([]);
      expect(await db.db.select().from(schema.intents)).toEqual([]);
      expect(logs.some((l) => l.includes("not on HCS yet"))).toBe(true);
    });

    it("rewrites a failed HCS entry on a later tick, byte for byte, and stores its sequence", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      await addCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const submit = ops.submitHcs;
      const failed: string[] = [];
      ops.submitHcs = async (client, topic, message) => {
        if (message.type === "decision") {
          failed.push(encodeHcsMessage(message));
          throw new Error("BUSY");
        }
        return submit(client, topic, message);
      };
      await tick(deps(ops));
      const [first] = await db.db.select().from(schema.decisions);
      expect(first).toMatchObject({ verdict: "allow", hcsSequence: null });

      ops.submitHcs = submit;
      await tick(deps(ops));

      const retried = calls.hcs.filter((m) => m.type === "decision");
      expect(retried.map((m) => encodeHcsMessage(m))).toEqual(failed);
      const rows = await db.db.select().from(schema.decisions);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.hcsSequence).toBe(2);
    });

    it("settles an UNKNOWN trade from the mirror node with a settled row", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      const card = await addCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      ops.swap = async () => ({ ok: false, txId: "0.0.9@5.0", status: "UNKNOWN", error: "timeout" });
      await tick(deps(ops));
      // Still on its way: nothing is settled while the mirror node has no record of it.
      await tick(deps(ops));
      expect(await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"))).toEqual([]);

      ops.getTransactionResult = async (txId) => ({ txId, status: "SUCCESS" });
      await tick(deps(ops));
      await tick(deps(ops));

      const settled = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"));
      expect(settled).toHaveLength(1);
      expect(settled[0]).toMatchObject({ verdict: "allow", txId: "0.0.9@5.0", txStatus: "SUCCESS" });
      expect(settled[0]!.explanation).toMatch(/went through/);
      expect(calls.hcs.filter((m) => m.type === "decision" && m.event === "settled")).toEqual([
        expect.objectContaining({ cardId: card.id, txId: "0.0.9@5.0" }),
      ]);
      // The trade gap keeps the card quiet after a trade that may have gone through.
      expect(await db.db.select().from(schema.intents)).toHaveLength(1);
    });

    it("recovers the trade of an intent a crashed worker left without a decision", async () => {
      await addVault(A);
      await addCharter(A.owner, 2, 1, new Date(Date.now() - 3_600_000));
      const card = await addCard(A.owner);
      const [orphan] = await db.db
        .insert(schema.intents)
        .values({ cardId: card.id, tokenIn: "HBAR", tokenOut: SAUCE, amountIn: 1, expectedSlippageBps: 1, hash: "crashed", reason: "r", createdAt: new Date(Date.now() - 3 * 60_000) })
        .returning();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const asked: string[] = [];
      ops.findTransactionByMemo = async (payer, memo) => {
        asked.push(`${payer} ${memo}`);
        return { txId: "0.0.500@1700000000.000000001", status: "CONTRACT_REVERT_EXECUTED" };
      };

      await tick(deps(ops));
      await tick(deps(ops));

      expect(asked).toEqual([`0.0.500 alter intent ${orphan!.id}`]);
      const rows = await db.db.select().from(schema.decisions);
      expect(rows).toEqual([
        expect.objectContaining({ intentId: orphan!.id, event: "evaluated", verdict: "allow", txStatus: "CONTRACT_REVERT_EXECUTED", charterHash: `charter-${A.owner}-v1` }),
      ]);
      expect(rows[0]!.explanation).toMatch(/stopped after sending this trade.*did not go through/);
      expect(calls.hcs.filter((m) => m.type === "decision")).toHaveLength(1);
    });

    it("retries deleting a turned-down schedule until it succeeds", async () => {
      await addVault(B);
      await addCharter(B.owner, 0.5);
      await addCard(B.owner);
      await seedRise();
      const wallets = new Map([[B.vault, wallet(B.vault)]]);
      await tick(deps(fakeChain(wallets).ops));
      const ask = await askOf(B.owner);
      await db.db.update(schema.approvals).set({ status: "rejected", decidedAt: new Date() }).where(eq(schema.approvals.id, ask.id));

      const { ops, calls } = fakeChain(wallets);
      let failures = 2;
      ops.deleteSchedule = async (_c, id) => {
        if (failures-- > 0) throw new Error("BUSY");
        calls.deleted.push(id);
      };
      await tick(deps(ops));
      expect((await askOf(B.owner)).scheduleClosedAt).toBeNull();
      await tick(deps(ops));
      await tick(deps(ops));
      await tick(deps(ops));

      expect(calls.deleted).toEqual([ask.scheduleId]);
      const closed = await askOf(B.owner);
      expect(closed.scheduleClosedAt).not.toBeNull();
      expect(closed.status).toBe("rejected");
    });

    it("logs a turned-down ask whose schedule ran anyway as executed", async () => {
      await addVault(B);
      await addCharter(B.owner, 0.5);
      const cardB = await addCard(B.owner);
      await seedRise();
      const wallets = new Map([[B.vault, wallet(B.vault)]]);
      await tick(deps(fakeChain(wallets).ops));
      const ask = await askOf(B.owner);
      await db.db.update(schema.approvals).set({ status: "rejected", decidedAt: new Date() }).where(eq(schema.approvals.id, ask.id));
      const first = fakeChain(wallets);
      first.ops.deleteSchedule = async () => {
        throw new Error("SCHEDULE_ALREADY_EXECUTED");
      };
      await tick(deps(first.ops));

      const later = fakeChain(wallets, { [ask.scheduleId!]: { executedAt: "1700000000.000000001", result: "SUCCESS", gone: null } });
      await tick(deps(later.ops));
      await tick(deps(later.ops));

      expect(await askOf(B.owner)).toMatchObject({ status: "approved", txStatus: "SUCCESS", txId: "1700000000.000000001" });
      const events = (await db.db.select().from(schema.decisions)).map((d) => d.event);
      expect(events).toEqual(["evaluated", "rejected", "approved"]);
      const approved = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "approved"));
      expect(approved[0]!.explanation).toMatch(/turned down.*ran\. The trade went through/);
      expect(later.calls.hcs.filter((m) => m.type === "decision" && m.event === "approved")).toEqual([
        expect.objectContaining({ cardId: cardB.id, txId: "1700000000.000000001" }),
      ]);
    });

    it("closes a pending ask whose schedule cannot be read once its life is over", async () => {
      await addVault(B);
      await addCharter(B.owner, 0.5);
      await addCard(B.owner);
      await seedRise();
      const wallets = new Map([[B.vault, wallet(B.vault)]]);
      await tick(deps(fakeChain(wallets).ops));
      const ask = await askOf(B.owner);
      const { ops } = fakeChain(wallets);
      ops.getScheduleExecution = async () => {
        throw new Error("mirror 503");
      };
      await tick(deps(ops));
      expect((await askOf(B.owner)).status).toBe("pending");

      await db.db.update(schema.approvals).set({ createdAt: new Date(Date.now() - 36 * 60_000) }).where(eq(schema.approvals.id, ask.id));
      await tick(deps(ops));

      const closed = await askOf(B.owner);
      expect(closed.status).toBe("rejected");
      expect(closed.note).toMatch(/could not be read/);
    });

    it("waits 5 minutes after a successful trade whatever the card's cooldown", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      const card = await addCard(A.owner);
      await seedRise();
      await pastTrade(card.id, 3);
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

      await tick(deps(ops));

      expect(calls.swaps).toEqual([]);
      expect(await db.db.select().from(schema.intents)).toHaveLength(1);
    });

    it("refuses once per day when an owner is over the agent fee allowance", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      const card = await addCard(A.owner);
      await seedRise();
      // One swap today (~0.06 HBAR in fees) is over an allowance of 0.05.
      await pastTrade(card.id, 6);
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const capped = (): AgentDeps => ({ ...deps(ops), config: { agentId: "0.0.500", agentKey: "unused", topicId: "0.0.600", maxGasHbarPerOwnerDay: 0.05 } });

      await tick(capped());
      await tick(capped());

      expect(calls.swaps).toEqual([]);
      const rows = await db.db
        .select({ verdict: schema.decisions.verdict, failedCheck: schema.decisions.failedCheck, explanation: schema.decisions.explanation })
        .from(schema.decisions)
        .innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id))
        .where(eq(schema.intents.cardId, card.id))
        .orderBy(schema.decisions.id);
      expect(rows.map((r) => r.verdict)).toEqual(["allow", "refuse"]);
      expect(rows[1]).toMatchObject({ failedCheck: "daily_cap" });
      expect(rows[1]!.explanation).toMatch(/fee allowance/);
      expect(logs.filter((l) => l.includes("over the agent fee allowance"))).toHaveLength(1);
    });

    it("stops the tick without trading when the lock connection is lost", async () => {
      await addVault(A);
      await addCharter(A.owner, 2);
      await addCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const quote = ops.quoteHbarToToken;
      ops.quoteHbarToToken = async (...args) => {
        // Kill the connection holding the tick lock, in this test database only.
        await db.pool.query(
          `select pg_terminate_backend(l.pid) from pg_locks l
           where l.locktype = 'advisory' and l.objid::bigint = $1 and l.objsubid = 1
             and l.database = (select oid from pg_database where datname = current_database())`,
          [TICK_LOCK_KEY],
        );
        return quote(...args);
      };

      await expect(tick(deps(ops))).rejects.toBeInstanceOf(LockLost);
      expect(calls.swaps).toEqual([]);
      expect(await db.db.select().from(schema.decisions)).toEqual([]);
    });
  });
});
