import type { Address, PoolState, WalletState } from "@alter/chain";
import { createDb, createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_EXPIRED_NOTE, LockLost, pausesOnceCard, TICK_LOCK_KEY, tick, type AgentDeps, type AgentWalletClient, type ChainOps } from "./agent.js";

const ACME = "0x00000000000000000000000000000000000000a1";
const OTHER = "0x00000000000000000000000000000000000000a2";
const A = { owner: "0x00000000000000000000000000000000000000d1", vault: "0x00000000000000000000000000000000000a0001" as Address };
const B = { owner: "0x00000000000000000000000000000000000000d2", vault: "0x00000000000000000000000000000000000b0002" as Address };
const AGENT = "0x00000000000000000000000000000000000000ee";
/** ETH per whole token (18 decimals). */
const PRICE = 0.00002;
const ETH = 10n ** 18n;
const hash = (n: number | string) => `0x${String(n).padStart(64, "0")}`;

interface Calls {
  readWallet: Address[];
  swaps: { wallet: Address; amountIn: bigint }[];
  sells: { wallet: Address; units: bigint; minOut: bigint }[];
  versionReads: Address[];
  receipts: string[];
}

function wallet(address: Address, over: Partial<WalletState> = {}): WalletState {
  return {
    address,
    contractId: address,
    owner: address,
    agent: address,
    paused: false,
    perTradeLimit: ETH / 500n, // 0.002 ETH
    dailyCap: ETH / 100n, // 0.01 ETH
    spentToday: 0n,
    balance: ETH / 10n, // 0.1 ETH
    tokens: [],
    ...over,
  };
}

const pool = (): PoolState => ({
  token: { tokenId: ACME, address: ACME as Address, symbol: "ACME", decimals: 18 },
  pair: "0x00000000000000000000000000000000000ffff1",
  reserveEth: 1n,
  reserveToken: 1n,
  priceEth: PRICE,
});

/** The fake receipts: tx hash -> status. A hash not listed has no receipt yet. */
function fakeChain(wallets: Map<string, WalletState | Error>, versions: Record<string, number> = {}, receipts: Record<string, "success" | "reverted"> = {}) {
  const calls: Calls = { readWallet: [], swaps: [], sells: [], versionReads: [], receipts: [] };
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
    quoteEthToToken: async (wei) => BigInt(Math.round((Number(wei) / 1e18 / PRICE) * 1e18)),
    quoteTokenToEth: async (units) => BigInt(Math.round((Number(units) / 1e18) * PRICE * 1e18)),
    async swap(_client, address, [, amountIn]) {
      calls.swaps.push({ wallet: address, amountIn });
      return { ok: true, txId: hash(calls.swaps.length), status: "success" };
    },
    async sell(_client, address, [, units, minOut]) {
      calls.sells.push({ wallet: address, units, minOut });
      return { ok: true, txId: hash(100 + calls.sells.length), status: "success" };
    },
    async vaultVersion(address) {
      calls.versionReads.push(address);
      return versions[address] ?? 2;
    },
    async getTransactionResult(txId) {
      calls.receipts.push(txId);
      const status = receipts[txId];
      return status ? { txId, status } : null;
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
    walletClient: {} as AgentWalletClient,
    config: { agentId: AGENT, agentKey: "unused" },
    log: (m) => logs.push(m),
    chain,
  });

  async function addVault(o: { owner: string; vault: Address }) {
    await db.db.insert(schema.vaults).values({ ownerAccountId: o.owner, ownerEvm: o.owner, contractId: o.vault, address: o.vault, deployTx: hash(1) });
  }

  async function addCharter(owner: string, maxTradeAmount: number, version = 1, createdAt = new Date()) {
    await db.db.insert(schema.charters).values({
      createdAt,
      ownerAccountId: owner,
      version,
      hash: `charter-${owner}-v${version}`,
      statement: "test",
      allowedTokens: [ACME],
      bannedTokens: [],
      maxTradeAmount,
      dailyCapAmount: 0.01,
      maxSlippageBps: 100,
    });
  }

  async function addCard(owner: string, status: "armed" | "pending_allow" | "paused" = "armed", tokenOut = ACME, priceChangePct = 0.5) {
    const [row] = await db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: owner,
        sourceText: `card of ${owner}`,
        conditions: { priceChangePct, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
        action: { tokenOut, sizeAmount: 0.001 },
        status,
      })
      .returning();
    return row!;
  }

  async function seedRise() {
    // One older price in the window; the tick adds the current pool price (+1%).
    for (const tokenId of [ACME, OTHER]) {
      await db.db.insert(schema.pricePoints).values({ tokenId, price: 0.0000198, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * 60_000) });
    }
  }

  async function decisionsByCard() {
    const rows = await db.db
      .select({ cardId: schema.intents.cardId, verdict: schema.decisions.verdict, failedCheck: schema.decisions.failedCheck, charterHash: schema.decisions.charterHash, checks: schema.decisions.checks, txId: schema.decisions.txId })
      .from(schema.decisions)
      .innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id));
    return new Map(rows.map((r) => [r.cardId, r]));
  }

  const outcomes = async (cardId: string) =>
    (await db.db.select().from(schema.agentEvents).where(eq(schema.agentEvents.cardId, cardId)).orderBy(schema.agentEvents.id))
      .filter((e) => e.kind === "card_eval")
      .map((e) => (e.detail as { outcome: string }).outcome);

  it("runs each owner's card against its own vault and its own charter", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.0005); // B's card (0.001 ETH) is above B's per-trade limit
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    expect(calls.readWallet.sort()).toEqual([A.vault, B.vault].sort());
    const byCard = await decisionsByCard();
    expect(byCard.get(cardA.id)).toMatchObject({ verdict: "allow", charterHash: `charter-${A.owner}-v1`, txId: hash(1) });
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "ask", failedCheck: "per_trade_limit", charterHash: `charter-${B.owner}-v1` });

    expect(calls.swaps).toEqual([{ wallet: A.vault, amountIn: ETH / 1000n }]);
    expect(calls.sells).toEqual([]);
    const approvals = await db.db.select().from(schema.approvals);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ ownerAccountId: B.owner, status: "pending", txId: null, txStatus: null });
  });

  it("reads each vault's logs through the event store, from the vault's deploy block", async () => {
    await db.db.insert(schema.vaults).values({ ownerAccountId: A.owner, ownerEvm: A.owner, contractId: A.vault, address: A.vault, deployTx: hash(1), deployBlock: 1234n });
    await addCharter(A.owner, 0.002);
    await addCard(A.owner);
    await seedRise();
    const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    const seen: { store: unknown; fromBlock?: bigint }[] = [];
    const read = ops.readWallet;
    ops.readWallet = async (address, opts) => {
      seen.push({ store: opts?.store, fromBlock: opts?.fromBlock });
      return read(address, opts);
    };
    // An in-memory store: the worker passes it on and builds nothing else.
    const eventStore = { load: async () => [], save: async () => {}, lastBlock: async () => null } as unknown as NonNullable<AgentDeps["eventStore"]>;

    await tick({ ...deps(ops), eventStore });
    await tick({ ...deps(ops), eventStore });

    expect(seen[0]).toEqual({ store: eventStore, fromBlock: 1234n });
    expect(seen.every((x) => x.store === eventStore && x.fromBlock === 1234n)).toBe(true);
  });

  it("stores an ask with a 30 minute life and the exact bound the agent proposed, and sends nothing", async () => {
    await addVault(B);
    await addCharter(B.owner, 0.0005);
    const card = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[B.vault, wallet(B.vault)]]));
    const before = Date.now();

    await tick(deps(ops));

    const [ask] = await db.db.select().from(schema.approvals);
    const [intent] = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, card.id));
    expect(ask).toMatchObject({ intentId: intent!.id, status: "pending" });
    // 0.001 ETH at 0.00002 ETH/token is 50 tokens; the 1% Charter slippage leaves 49.5.
    expect(ask!.minAmountOut).toBe("49500000000000000000");
    expect(intent).toMatchObject({ tokenOut: ACME, tokenIn: "ETH", amountIn: 0.001 });
    expect(ask!.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 30 * 60_000);
    expect(ask!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    expect(calls.swaps).toEqual([]);
    expect(calls.sells).toEqual([]);
    // The card stays quiet while its ask is open.
    await tick(deps(ops));
    expect((await outcomes(card.id)).at(-1)).toBe("waiting_approval");
    expect(await db.db.select().from(schema.approvals)).toHaveLength(1);
  });

  it("lets one of an owner's cards on a token buy per move: the deepest trigger, then a gap for all of them", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.002);
    // Both of A's ACME cards match the +1% move; the older one has the shallower trigger.
    const shallow = await addCard(A.owner, "armed", ACME, 0.5);
    const deep = await addCard(A.owner, "armed", ACME, 0.8);
    const other = await addCard(B.owner, "armed", ACME, 0.5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.get(deep.id)).toMatchObject({ verdict: "allow" });
    expect(byCard.has(shallow.id)).toBe(false);
    // Another owner's card on the same token is not held back.
    expect(byCard.get(other.id)).toMatchObject({ verdict: "allow" });
    expect(calls.swaps.map((s) => s.wallet).sort()).toEqual([A.vault, B.vault].sort());
    expect(await outcomes(shallow.id)).toEqual(["token_busy"]);

    // Next tick, still inside the move: the shallow card never traded, but ACME just did, so it waits too.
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
        action: { side: "sell", tokenOut: ACME, sellPct },
        status: "armed",
      })
      .returning();
    return row!;
  }
  // 1000 ACME at 0.00002 ETH is 0.02 ETH of a 0.12 ETH vault.
  const holding = { balance: ETH / 10n, tokens: [{ tokenId: ACME, balance: 1000n * ETH }] };

  it("sells a share of the holding after a rise, held to the same ETH limits", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    const card = await addSellCard(A.owner, 5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, holding)]]));

    await tick(deps(ops));

    // 5% of 1000 ACME = 50 ACME, about 0.001 ETH: under the 0.002 ETH limit, so the agent sells.
    expect(calls.sells).toEqual([{ wallet: A.vault, units: 50n * ETH, minOut: ((ETH / 1000n) * 99n) / 100n }]);
    expect(calls.swaps).toEqual([]);
    const [intent] = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, card.id));
    expect(intent).toMatchObject({ side: "sell", tokenOut: ACME, amountIn: 0.001, tokenAmount: 50 });
    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "allow", txId: hash(101) });
  });

  it("asks the owner to approve a sale over the per-trade limit, bound to the token amount, and sends nothing", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.0005);
    const card = await addSellCard(A.owner, 5);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, holding)]]));

    await tick(deps(ops));

    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "ask", failedCheck: "per_trade_limit" });
    const [ask] = await db.db.select().from(schema.approvals);
    const [intent] = await db.db.select().from(schema.intents);
    expect(intent).toMatchObject({ side: "sell", tokenAmount: 50, tokenOut: ACME });
    // Least ETH back: the 0.001 ETH quote less the 1% Charter slippage, in wei.
    expect(ask).toMatchObject({ intentId: intent!.id, status: "pending", minAmountOut: String(((ETH / 1000n) * 99n) / 100n) });
    expect(calls.sells).toEqual([]);
  });

  it("skips a sale too small to be worth the fee, and a vault that cannot sell, reading its version once", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.002);
    const tiny = await addSellCard(A.owner, 1); // 1 ACME of 100, about 0.00002 ETH
    const old1 = await addSellCard(B.owner, 5);
    const old2 = await addSellCard(B.owner, 10);
    await seedRise();
    const small = { balance: ETH / 10n, tokens: [{ tokenId: ACME, balance: 100n * ETH }] };
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, small)], [B.vault, wallet(B.vault, holding)]]), { [B.vault]: 1 });

    await tick(deps(ops));

    expect(calls.sells).toEqual([]);
    expect(await db.db.select().from(schema.intents)).toEqual([]);
    expect((await outcomes(tiny.id)).at(-1)).toBe("too_small");
    expect((await outcomes(old1.id)).at(-1)).toBe("vault_cannot_sell");
    expect((await outcomes(old2.id)).at(-1)).toBe("vault_cannot_sell");
    expect(calls.versionReads.filter((v) => v === B.vault)).toHaveLength(1);
  });

  it("never sells with nothing held", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    await addSellCard(A.owner, 50);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    await tick(deps(ops));
    expect(calls.sells).toEqual([]);
    expect(calls.versionReads).toEqual([]);
  });

  it("uses each vault's own balance and spend for its cards", async () => {
    const C = { owner: "0x00000000000000000000000000000000000000d3", vault: "0x00000000000000000000000000000000000c0003" as Address };
    for (const o of [A, B, C]) {
      await addVault(o);
      await addCharter(o.owner, 0.002);
    }
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    const cardC = await addCard(C.owner);
    await seedRise();
    const { ops, calls } = fakeChain(
      new Map([
        [A.vault, wallet(A.vault)],
        // B already spent 0.0095 of its 0.01 ETH today.
        [B.vault, wallet(B.vault, { spentToday: (ETH * 95n) / 10_000n })],
        // C is almost all ACME already: over the card's 60% exposure.
        [C.vault, wallet(C.vault, { balance: ETH / 1000n, tokens: [{ tokenId: ACME, balance: 5000n * ETH }] })],
      ]),
    );

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.get(cardA.id)).toMatchObject({ verdict: "allow" });
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "refuse", failedCheck: "daily_cap" });
    expect(JSON.stringify(byCard.get(cardB.id)!.checks)).toContain("0.0095 ETH spent today");
    expect(byCard.has(cardC.id)).toBe(false);
    expect(calls.swaps.map((s) => s.wallet)).toEqual([A.vault]);
  });

  it("backs off a card refused again and again, per card and vault, not for everyone", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.002);
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    // Card A was refused for the daily cap three times in a row, five minutes ago: it waits 2 x 2^3 = 16 minutes.
    const past = new Date(Date.now() - 5 * 60_000);
    // The card is older than its refusals (only decisions since the card last changed count).
    await db.db.update(schema.cards).set({ updatedAt: new Date(Date.now() - 60 * 60_000) }).where(eq(schema.cards.id, cardA.id));
    for (let n = 0; n < 3; n++) {
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: cardA.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: `past-${n}`, reason: "r", createdAt: past })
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
    expect(calls.swaps).toEqual([{ wallet: B.vault, amountIn: ETH / 1000n }]);
  });

  it("a card the owner changed after its refusals (a coach resize) is evaluated again at once, not backed off", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    const cardA = await addCard(A.owner);
    await seedRise();
    const past = new Date(Date.now() - 5 * 60_000);
    for (let n = 0; n < 3; n++) {
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: cardA.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: `old-${n}`, reason: "r", createdAt: past })
        .returning();
      await db.db.insert(schema.decisions).values({ intentId: intent!.id, verdict: "refuse", failedCheck: "slippage", checks: [], charterHash: "h", explanation: "e", createdAt: past });
    }
    // addCard stamps updatedAt now: the card changed after those three refusals.
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

    await tick(deps(ops));

    expect(calls.swaps).toEqual([{ wallet: A.vault, amountIn: ETH / 1000n }]);
  });

  it("keeps going when one owner's vault read fails", async () => {
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.002);
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map<string, WalletState | Error>([[A.vault, new Error("rpc 503")], [B.vault, wallet(B.vault)]]));

    await tick(deps(ops));

    const byCard = await decisionsByCard();
    expect(byCard.has(cardA.id)).toBe(false);
    expect(byCard.get(cardB.id)).toMatchObject({ verdict: "allow" });
    expect(calls.swaps).toEqual([{ wallet: B.vault, amountIn: ETH / 1000n }]);
    const [status] = await db.db.select().from(schema.workerStatus);
    expect(status!.detail).toMatchObject({ lastError: "rpc 503", vaults: 1 });
    expect(logs.some((l) => l.includes(`vault ${A.vault} of ${A.owner} failed`))).toBe(true);
  });

  it("skips owners without a vault and never trades non-armed cards", async () => {
    const NOVAULT = "0x00000000000000000000000000000000000000d4";
    await addVault(A);
    await addCharter(A.owner, 0.002);
    await addCharter(NOVAULT, 0.002);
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
    await addCharter(A.owner, 0.002);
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

  it("stores the intent before the trade is sent", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    const card = await addCard(A.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    const seen: { intents: string[]; decisions: number }[] = [];
    const swap = ops.swap;
    ops.swap = async (client, address, args) => {
      const stored = await db.db.select().from(schema.intents).where(eq(schema.intents.cardId, card.id));
      seen.push({ intents: stored.map((i) => i.id), decisions: (await db.db.select().from(schema.decisions)).length });
      return swap(client, address, args);
    };

    await tick(deps(ops));

    expect(calls.swaps).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.intents).toHaveLength(1);
    expect(seen[0]!.decisions).toBe(0);
    expect((await decisionsByCard()).get(card.id)).toMatchObject({ verdict: "allow", txId: hash(1) });
  });

  it("keeps a card in cooldown after a crash left its intent without a decision", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    const card = await addCard(A.owner);
    await seedRise();
    // What a worker that died after sending the swap leaves behind.
    await db.db
      .insert(schema.intents)
      .values({ cardId: card.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: "crashed", reason: "r", createdAt: new Date(Date.now() - 60_000) });
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

    await tick(deps(ops));

    expect(calls.swaps).toEqual([]);
    expect(await db.db.select().from(schema.intents)).toHaveLength(1);
  });

  it("stores the hash of a trade whose receipt timed out, with an unknown status", async () => {
    await addVault(A);
    await addCharter(A.owner, 0.002);
    await addCard(A.owner);
    await seedRise();
    const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
    ops.swap = async () => ({ ok: false, txId: hash(5), status: "UNKNOWN", error: "timeout" });

    await tick(deps(ops));

    const [row] = await db.db.select().from(schema.decisions);
    expect(row).toMatchObject({ verdict: "allow", txId: hash(5), txStatus: "UNKNOWN" });
    expect(row!.explanation).toMatch(/sent as 0x0+5,.*may or may not have gone through/);
  });

  it("neither trades nor asks for a vault whose agent was revoked, and says so", async () => {
    const ZERO = "0x0000000000000000000000000000000000000000" as Address;
    await addVault(A);
    await addVault(B);
    await addCharter(A.owner, 0.002);
    await addCharter(B.owner, 0.0005); // would be an ask
    const cardA = await addCard(A.owner);
    const cardB = await addCard(B.owner);
    await seedRise();
    const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault, { agent: ZERO })], [B.vault, wallet(B.vault, { agent: ZERO })]]));

    await tick(deps(ops));

    expect(calls.swaps).toEqual([]);
    expect(await db.db.select().from(schema.approvals)).toEqual([]);
    const byCard = await decisionsByCard();
    for (const id of [cardA.id, cardB.id]) {
      expect(byCard.get(id)).toMatchObject({ verdict: "refuse", failedCheck: "paused" });
      expect(JSON.stringify(byCard.get(id)!.checks)).toContain("You revoked the agent's key");
    }
  });

  it("refuses a revoked agent at most once per dip", async () => {
    const ZERO = "0x0000000000000000000000000000000000000000" as Address;
    for (const o of [A, B]) {
      await addVault(o);
      await addCharter(o.owner, 0.002);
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
          action: { tokenOut: ACME, sizeAmount: 0.001 },
          status: "armed",
          // Older than its refusal: only decisions since the card last changed count.
          updatedAt: new Date(Date.now() - 60 * 60_000),
        })
        .returning();
      const at = new Date(Date.now() - minutesAgo * 60_000);
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: card!.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: `r${minutesAgo}`, reason: "r", createdAt: at })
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
  });

  describe("one-shot cards (Watch, docs/watch/contract.md §3; green at stage 6)", () => {
    it("pausesOnceCard: an ask or a sent trade that did not revert pauses; a revert or a refusal does not", () => {
      expect(pausesOnceCard({ verdict: "allow", txId: hash(1), txStatus: "success" })).toBe(true);
      expect(pausesOnceCard({ verdict: "allow", txId: hash(1), txStatus: "UNKNOWN" })).toBe(true);
      expect(pausesOnceCard({ verdict: "ask", txId: null, txStatus: null })).toBe(true);
      expect(pausesOnceCard({ verdict: "allow", txId: hash(1), txStatus: "reverted" })).toBe(false);
      expect(pausesOnceCard({ verdict: "allow", txId: "", txStatus: "reverted" })).toBe(false);
      expect(pausesOnceCard({ verdict: "refuse", txId: null, txStatus: null })).toBe(false);
    });

    /** A card with `once` set; red with "not implemented" until the stage 6 migration adds cards.once. */
    async function addOnceCard(owner: string) {
      if (!("once" in schema.cards)) throw new Error("not implemented: cards.once (contract §3, stage 6)");
      const card = await addCard(owner);
      await db.db.update(schema.cards).set({ once: true } as never).where(eq(schema.cards.id, card.id));
      return card;
    }
    const statusOf = async (id: string) => (await db.db.select().from(schema.cards).where(eq(schema.cards.id, id)))[0]!.status;
    const decisionsOf = async (cardId: string) => [...(await decisionsByCard()).values()].filter((d) => d.cardId === cardId);

    it("a once card trades once: 1 decision with a txId, the card is paused, and a second move sends nothing", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
      const card = await addOnceCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

      await tick(deps(ops));
      expect(await decisionsOf(card.id)).toEqual([expect.objectContaining({ verdict: "allow", txId: hash(1) })]);
      expect(await statusOf(card.id)).toBe("paused");

      // A second move: the card is paused, so it is not evaluated and nothing is sent.
      await db.db.insert(schema.pricePoints).values({ tokenId: ACME, price: 0.0000196, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 60_000) });
      await tick(deps(ops));
      expect(calls.swaps).toHaveLength(1);
      const rows = await db.db.select({ cardId: schema.intents.cardId }).from(schema.decisions).innerJoin(schema.intents, eq(schema.decisions.intentId, schema.intents.id));
      expect(rows.filter((r) => r.cardId === card.id)).toHaveLength(1);
    });

    it("a once card whose trade timed out (UNKNOWN) is paused: a sent trade may have gone through", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
      const card = await addOnceCard(A.owner);
      await seedRise();
      const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      ops.swap = async () => ({ ok: false, txId: hash(5), status: "UNKNOWN", error: "timeout" });
      await tick(deps(ops));
      expect(await statusOf(card.id)).toBe("paused");
    });

    it("a once card that asked the owner is paused", async () => {
      await addVault(B);
      await addCharter(B.owner, 0.0005);
      const card = await addOnceCard(B.owner);
      await seedRise();
      const { ops } = fakeChain(new Map([[B.vault, wallet(B.vault)]]));
      await tick(deps(ops));
      expect(await decisionsOf(card.id)).toEqual([expect.objectContaining({ verdict: "ask" })]);
      expect(await statusOf(card.id)).toBe("paused");
    });

    it("after a revert, a once card stays armed", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
      const card = await addOnceCard(A.owner);
      await seedRise();
      const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      ops.swap = async () => ({ ok: false, txId: hash(7), status: "reverted", revert: "OverDailyCap(1, 1)" });
      await tick(deps(ops));
      expect(await statusOf(card.id)).toBe("armed");
    });

    it("after a Charter refusal (today's cap), a once card stays armed", async () => {
      await addVault(B);
      await addCharter(B.owner, 0.002);
      const card = await addOnceCard(B.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[B.vault, wallet(B.vault, { spentToday: (ETH * 95n) / 10_000n })]]));
      await tick(deps(ops));
      expect(await decisionsOf(card.id)).toEqual([expect.objectContaining({ verdict: "refuse", failedCheck: "daily_cap" })]);
      expect(await statusOf(card.id)).toBe("armed");
      expect(calls.swaps).toEqual([]);
    });
  });

  describe("approvals", () => {
    async function askOf(owner: string) {
      const [a] = await db.db.select().from(schema.approvals).where(eq(schema.approvals.ownerAccountId, owner));
      return a!;
    }

    /** An over-limit ask made by one tick. */
    async function makeAsk() {
      await addVault(B);
      await addCharter(B.owner, 0.0005);
      const card = await addCard(B.owner);
      await seedRise();
      const wallets = new Map([[B.vault, wallet(B.vault)]]);
      await tick(deps(fakeChain(wallets).ops));
      return { card, wallets, ask: await askOf(B.owner) };
    }

    it("expires a pending ask past its expiry: closed, logged once with an expired explanation, nothing sent", async () => {
      const { wallets, ask } = await makeAsk();
      await db.db.update(schema.approvals).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.approvals.id, ask.id));
      const later = fakeChain(wallets);

      await tick(deps(later.ops));
      await tick(deps(later.ops));

      const closed = await askOf(B.owner);
      expect(closed.status).toBe("rejected");
      expect(closed.note).toBe(ASK_EXPIRED_NOTE);
      expect(closed.decidedAt).not.toBeNull();
      expect(closed.loggedAt).not.toBeNull();
      expect(later.calls.swaps).toEqual([]);
      const rows = await db.db.select().from(schema.decisions).orderBy(schema.decisions.id);
      expect(rows.map((r) => r.event)).toEqual(["evaluated", "rejected"]);
      expect(rows[1]).toMatchObject({ verdict: "ask", txId: null, txStatus: null });
      expect(rows[1]!.explanation).toMatch(/expired.*30 minutes.*Nothing was traded/);
    });

    it("leaves a pending ask that has not expired alone", async () => {
      const { wallets } = await makeAsk();
      await tick(deps(fakeChain(wallets).ops));
      expect((await askOf(B.owner)).status).toBe("pending");
      expect(await db.db.select().from(schema.decisions)).toHaveLength(1);
    });

    it("reads the receipt of an approved ask, records its result and logs the owner's answer", async () => {
      const { card, wallets, ask } = await makeAsk();
      // What the api stores when the owner approves: the hash of the transaction the owner's wallet sent.
      await db.db.update(schema.approvals).set({ status: "approved", txId: hash(77), decidedAt: new Date() }).where(eq(schema.approvals.id, ask.id));
      const pendingReceipt = fakeChain(wallets);

      // Not mined yet: nothing is recorded or logged.
      await tick(deps(pendingReceipt.ops));
      expect(pendingReceipt.calls.receipts).toContain(hash(77));
      expect(await askOf(B.owner)).toMatchObject({ status: "approved", txStatus: null, loggedAt: null });
      expect(await db.db.select().from(schema.decisions)).toHaveLength(1);

      const mined = fakeChain(wallets, {}, { [hash(77)]: "success" });
      await tick(deps(mined.ops));
      await tick(deps(mined.ops));

      const done = await askOf(B.owner);
      expect(done).toMatchObject({ status: "approved", txId: hash(77), txStatus: "success" });
      expect(done.loggedAt).not.toBeNull();
      const answers = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "approved"));
      expect(answers).toHaveLength(1);
      expect(answers[0]).toMatchObject({ verdict: "ask", txId: hash(77), txStatus: "success", failedCheck: "per_trade_limit" });
      expect(answers[0]!.explanation).toMatch(/You approved.*it went through/);
      const events = (await db.db.select().from(schema.agentEvents).where(eq(schema.agentEvents.cardId, card.id))).filter((e) => e.kind === "reconcile");
      expect(events.map((e) => (e.detail as { what: string }).what)).toEqual(expect.arrayContaining(["ask_closed"]));
    });

    it("records an approved ask whose transaction reverted as not traded", async () => {
      const { wallets, ask } = await makeAsk();
      await db.db.update(schema.approvals).set({ status: "approved", txId: hash(78), decidedAt: new Date() }).where(eq(schema.approvals.id, ask.id));
      const chain = fakeChain(wallets, {}, { [hash(78)]: "reverted" });

      await tick(deps(chain.ops));
      await tick(deps(chain.ops));

      expect(await askOf(B.owner)).toMatchObject({ status: "approved", txStatus: "reverted" });
      const [answer] = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "approved"));
      expect(answer!.explanation).toMatch(/failed on-chain and nothing was traded \(reverted\)/);
    });

    it("counts an approved ask with no receipt long after the approval as not traded", async () => {
      const { wallets, ask } = await makeAsk();
      const long = new Date(Date.now() - 20 * 60_000);
      await db.db.update(schema.approvals).set({ status: "approved", txId: hash(79), decidedAt: long }).where(eq(schema.approvals.id, ask.id));
      const chain = fakeChain(wallets);

      await tick(deps(chain.ops));
      await tick(deps(chain.ops));

      expect(await askOf(B.owner)).toMatchObject({ txStatus: "NOT_FOUND" });
      const [answer] = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "approved"));
      expect(answer!.explanation).toMatch(/no transaction reached Base/);
    });

    it("logs a turned-down ask as the owner's rejection, and sends nothing", async () => {
      const { wallets, ask } = await makeAsk();
      await db.db.update(schema.approvals).set({ status: "rejected", note: "too big", decidedAt: new Date() }).where(eq(schema.approvals.id, ask.id));
      const chain = fakeChain(wallets);

      await tick(deps(chain.ops));
      await tick(deps(chain.ops));

      const rows = await db.db.select().from(schema.decisions).orderBy(schema.decisions.id);
      expect(rows.map((r) => r.event)).toEqual(["evaluated", "rejected"]);
      expect(rows[1]!.explanation).toMatch(/You turned down.*Nothing was traded.*too big/);
      expect(chain.calls.swaps).toEqual([]);
    });
  });

  describe("reliability", () => {
    async function pastTrade(cardId: string, minutesAgo: number) {
      const at = new Date(Date.now() - minutesAgo * 60_000);
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: `done-${minutesAgo}`, reason: "r", createdAt: at })
        .returning();
      await db.db.insert(schema.decisions).values({
        intentId: intent!.id,
        verdict: "allow",
        checks: [],
        charterHash: "h",
        explanation: "e",
        txId: hash(1),
        txStatus: "success",
        createdAt: at,
      });
    }

    it("settles an UNKNOWN trade from its receipt with a settled row", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
      await addCard(A.owner);
      await seedRise();
      const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      ops.swap = async () => ({ ok: false, txId: hash(5), status: "UNKNOWN", error: "timeout" });
      await tick(deps(ops));
      // Still on its way: nothing is settled while the node has no receipt for it.
      await tick(deps(ops));
      expect(await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"))).toEqual([]);

      ops.getTransactionResult = async (txId) => ({ txId, status: "success" });
      await tick(deps(ops));
      await tick(deps(ops));

      const settled = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"));
      expect(settled).toHaveLength(1);
      expect(settled[0]).toMatchObject({ verdict: "allow", txId: hash(5), txStatus: "success" });
      expect(settled[0]!.explanation).toMatch(/went through/);
      // The trade gap keeps the card quiet after a trade that may have gone through.
      expect(await db.db.select().from(schema.intents)).toHaveLength(1);
    });

    it("settles an UNKNOWN trade as never sent when no receipt ever shows", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
      const card = await addCard(A.owner);
      // Sent 20 minutes ago with no receipt since (the decisions table is append-only, so it is stored that way).
      const at = new Date(Date.now() - 20 * 60_000);
      const [intent] = await db.db
        .insert(schema.intents)
        .values({ cardId: card.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: "unknown", reason: "r", createdAt: at })
        .returning();
      await db.db
        .insert(schema.decisions)
        .values({ intentId: intent!.id, verdict: "allow", checks: [], charterHash: "h", explanation: "e", txId: hash(5), txStatus: "UNKNOWN", createdAt: at });
      const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

      await tick(deps(ops));

      const [settled] = await db.db.select().from(schema.decisions).where(eq(schema.decisions.event, "settled"));
      expect(settled).toMatchObject({ txId: hash(5), txStatus: "NOT_FOUND" });
      expect(settled!.explanation).toMatch(/never reached Base/);
    });

    it("writes up an intent a crashed worker left without a decision as not traded", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002, 1, new Date(Date.now() - 3_600_000));
      const card = await addCard(A.owner);
      const [orphan] = await db.db
        .insert(schema.intents)
        .values({ cardId: card.id, tokenIn: "ETH", tokenOut: ACME, amountIn: 0.001, expectedSlippageBps: 1, hash: "crashed", reason: "r", createdAt: new Date(Date.now() - 3 * 60_000) })
        .returning();
      const { ops } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));

      await tick(deps(ops));
      await tick(deps(ops));

      const rows = await db.db.select().from(schema.decisions);
      expect(rows).toEqual([
        expect.objectContaining({ intentId: orphan!.id, event: "evaluated", txId: null, txStatus: "NOT_FOUND", charterHash: `charter-${A.owner}-v1` }),
      ]);
      expect(rows[0]!.explanation).toMatch(/no transaction hash was recorded/);
    });

    it("waits 5 minutes after a successful trade whatever the card's cooldown", async () => {
      await addVault(A);
      await addCharter(A.owner, 0.002);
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
      await addCharter(A.owner, 0.002);
      const card = await addCard(A.owner);
      await seedRise();
      // One swap today (~0.00002 ETH in fees) is over an allowance of 0.00001.
      await pastTrade(card.id, 6);
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const capped = (): AgentDeps => ({ ...deps(ops), config: { agentId: AGENT, agentKey: "unused", maxGasEthPerOwnerDay: 0.00001 } });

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
      await addCharter(A.owner, 0.002);
      await addCard(A.owner);
      await seedRise();
      const { ops, calls } = fakeChain(new Map([[A.vault, wallet(A.vault)]]));
      const quote = ops.quoteEthToToken;
      ops.quoteEthToToken = async (...args) => {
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
