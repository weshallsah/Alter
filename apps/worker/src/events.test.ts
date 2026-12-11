import type { Address, PoolState, WalletState } from "@alter/chain";
import { AgentEventDetailSchemas, type AgentEventKind } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { asc } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TICK_LOCK_KEY, tick, type AgentDeps, type AgentWalletClient, type ChainOps } from "./agent.js";
import { resetPruneClock } from "./trace.js";

const SAUCE = "0x00000000000000000000000000000000000000a1";
const A = { owner: "0x00000000000000000000000000000000000000d1", vault: "0x00000000000000000000000000000000000a0001" as Address };
const B = { owner: "0x00000000000000000000000000000000000000d2", vault: "0x00000000000000000000000000000000000b0002" as Address };
const PRICE = 0.00002;
const ETH = 10n ** 18n;
const hash = (n: number) => `0x${String(n).padStart(64, "0")}`;

const wallet = (address: Address, over: Partial<WalletState> = {}): WalletState => ({
  address,
  contractId: address,
  owner: address,
  agent: address,
  paused: false,
  perTradeLimit: ETH / 500n,
  dailyCap: ETH / 100n,
  spentToday: 0n,
  balance: ETH / 10n,
  tokens: [],
  ...over,
});

const pool = (): PoolState => ({
  token: { tokenId: SAUCE, address: SAUCE as Address, symbol: "SAUCE", decimals: 18 },
  pair: "0x00000000000000000000000000000000000ffff1",
  reserveEth: 1n,
  reserveToken: 1n,
  priceEth: PRICE,
});

function fakeChain(wallets: Map<string, WalletState | Error>): ChainOps {
  let n = 0;
  return {
    async readWallet(address) {
      const w = wallets.get(address);
      if (!w || w instanceof Error) throw w ?? new Error(`no fake wallet ${address}`);
      return w;
    },
    getPool: async () => pool(),
    quoteEthToToken: async (wei) => BigInt(Math.round((Number(wei) / 1e18 / PRICE) * 1e18)),
    quoteTokenToEth: async (units) => BigInt(Math.round((Number(units) / 1e18) * PRICE * 1e18)),
    swap: async () => ({ ok: true, txId: hash(++n), status: "success" }),
    sell: async () => ({ ok: true, txId: hash(++n), status: "success" }),
    vaultVersion: async () => 2,
    getTransactionResult: async () => null,
  };
}

let db: TestDatabase;
let logs: string[];
beforeEach(async () => {
  db = await createTestDatabase();
  logs = [];
  resetPruneClock();
});
afterEach(async () => {
  await db.drop();
});

const deps = (chain: ChainOps): AgentDeps => ({
  db: db.db,
  walletClient: {} as AgentWalletClient,
  config: { agentId: "0x00000000000000000000000000000000000000ee", agentKey: "unused" },
  log: (m) => logs.push(m),
  chain,
});

async function owner(o: { owner: string; vault: Address }, maxTradeAmount: number, bannedTokens: string[] = []) {
  await db.db.insert(schema.vaults).values({ ownerAccountId: o.owner, ownerEvm: o.owner, contractId: o.vault, address: o.vault, deployTx: hash(1) });
  await db.db.insert(schema.charters).values({
    ownerAccountId: o.owner,
    version: 1,
    hash: `charter-${o.owner}`,
    statement: "test",
    allowedTokens: [SAUCE],
    bannedTokens,
    maxTradeAmount,
    dailyCapAmount: 0.01,
    maxSlippageBps: 100,
  });
  const [card] = await db.db
    .insert(schema.cards)
    .values({
      ownerAccountId: o.owner,
      sourceText: `card of ${o.owner}`,
      conditions: { priceChangePct: 0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 60 },
      action: { tokenOut: SAUCE, sizeAmount: 0.001 },
      status: "armed",
    })
    .returning();
  return card!;
}

/** One older price in the window; the tick adds the pool's price, a 1% rise. */
const seedRise = () =>
  db.db.insert(schema.pricePoints).values({ tokenId: SAUCE, price: 0.0000198, reserveEth: "1", reserveToken: "1", at: new Date(Date.now() - 2 * 60_000) });

const events = () => db.db.select().from(schema.agentEvents).orderBy(asc(schema.agentEvents.id));
type Row = Awaited<ReturnType<typeof events>>[number];
const kinds = (rows: Row[]) => rows.map((r) => r.kind);
const ofOwner = (rows: Row[], o: string) => rows.filter((r) => r.ownerAccountId === o);

/** The kinds one owner's traded card writes, from reading the vault to the decision and its swap. */
const cardSteps = (checks: number, act: AgentEventKind[]): AgentEventKind[] => [
  "vault_read",
  "card_eval",
  ...Array<AgentEventKind>(checks).fill("charter_check"),
  "decision",
  ...act,
];

function expectValidDetails(rows: Row[]) {
  for (const r of rows) expect(AgentEventDetailSchemas[r.kind].safeParse(r.detail).success, `${r.kind} ${JSON.stringify(r.detail)}`).toBe(true);
}

/** Global rows never carry an owner's account, vault or card. */
function expectGlobalRowsAnonymous(rows: Row[], owners: { owner: string; vault: string }[]) {
  for (const r of rows.filter((x) => x.ownerAccountId === null)) {
    expect(r.vault).toBeNull();
    expect(r.cardId).toBeNull();
    const text = JSON.stringify(r.detail);
    for (const o of owners) {
      expect(text).not.toContain(o.owner);
      expect(text.toLowerCase()).not.toContain(o.vault.toLowerCase());
    }
  }
}

describe("agent events written by a tick", () => {
  it("an allowed trade: tick, lock, price, vault, card, checks, decision, swap, end", async () => {
    const card = await owner(A, 0.002);
    await seedRise();
    const summary = await tick(deps(fakeChain(new Map([[A.vault, wallet(A.vault)]]))));
    expect(summary.vaultsRead).toBe(1);

    const rows = await events();
    const [decision] = await db.db.select().from(schema.decisions);
    const checks = decision!.checks.length;
    expect(checks).toBeGreaterThan(0);
    expect(kinds(rows)).toEqual(["tick_start", "lock", "price_read", ...cardSteps(checks, ["swap_sent"]), "tick_end"]);
    expect(new Set(rows.map((r) => r.tickId)).size).toBe(1);
    expectValidDetails(rows);
    expectGlobalRowsAnonymous(rows, [A]);

    const by = (k: string) => rows.filter((r) => r.kind === k);
    expect(by("lock")[0]).toMatchObject({ ownerAccountId: null, status: "ok", detail: { acquired: true } });
    expect(by("price_read")[0]).toMatchObject({ ownerAccountId: null, status: "ok", detail: { tokenId: SAUCE, symbol: "SAUCE", priceEth: PRICE } });
    expect(by("price_read")[0]!.ms).not.toBeNull();
    expect(by("vault_read")[0]).toMatchObject({
      ownerAccountId: A.owner,
      vault: A.vault,
      status: "ok",
      detail: { balanceEth: 0.1, paused: false, agentSet: true, spentTodayEth: 0, perTradeLimitEth: 0.002, dailyCapEth: 0.01 },
    });
    const evalRow = by("card_eval")[0]!;
    expect(evalRow).toMatchObject({ ownerAccountId: A.owner, cardId: card.id, status: "ok", detail: { tokenId: SAUCE, outcome: "trigger" } });
    expect(evalRow.detail).toMatchObject({
      trigger: { changePct: 1.01, thresholdPct: 0.5, windowMin: 5, pass: true },
      cooldown: { pass: true, minutesSince: null, waitMin: 2 },
      exposure: { pct: 0, maxPct: 60, pass: true },
    });
    expect(by("charter_check").map((r) => r.detail)).toEqual(decision!.checks.map((c) => ({ name: c.name, pass: c.pass, detail: c.detail })));
    expect(by("decision")[0]).toMatchObject({ cardId: card.id, detail: { verdict: "allow", rule: null, intentId: decision!.intentId, amountEth: 0.001 } });
    expect(by("swap_sent")[0]).toMatchObject({ status: "ok", cardId: card.id, detail: { txId: hash(1), txStatus: "success", amountEth: 0.001 } });
    expect(by("tick_end")[0]).toMatchObject({
      ownerAccountId: null,
      status: "ok",
      detail: { vaultsRead: 1, cardsEvaluated: 1, triggers: 1, decisions: 1, error: null },
    });
  });

  it("an ask: the per-trade check fails and the proposal waits for the owner, with nothing sent", async () => {
    const card = await owner(B, 0.0005);
    await seedRise();
    await tick(deps(fakeChain(new Map([[B.vault, wallet(B.vault)]]))));

    const rows = await events();
    const mine = ofOwner(rows, B.owner);
    const checks = mine.filter((r) => r.kind === "charter_check");
    expect(kinds(mine)).toEqual(cardSteps(checks.length, []));
    expect(checks.find((r) => r.detail.name === "per_trade_limit")).toMatchObject({ status: "fail", detail: { pass: false } });
    expect(mine.find((r) => r.kind === "decision")).toMatchObject({ cardId: card.id, detail: { verdict: "ask", rule: "per_trade_limit" } });
    expect(await db.db.select().from(schema.approvals)).toHaveLength(1);
    expectValidDetails(rows);
  });

  it("a refusal: no swap and no approval, only the decision", async () => {
    await owner(A, 0.002, [SAUCE]);
    await seedRise();
    await tick(deps(fakeChain(new Map([[A.vault, wallet(A.vault)]]))));

    const rows = await events();
    const mine = ofOwner(rows, A.owner);
    const checks = mine.filter((r) => r.kind === "charter_check");
    expect(kinds(mine)).toEqual(cardSteps(checks.length, []));
    const decision = mine.find((r) => r.kind === "decision")!;
    expect(decision.detail).toMatchObject({ verdict: "refuse" });
    expect(checks.find((r) => r.detail.name === decision.detail.rule)).toMatchObject({ status: "fail" });
    expect(rows.find((r) => r.kind === "tick_end")).toMatchObject({ detail: { decisions: 1, triggers: 1 } });
  });

  it("a card that does not trigger says why, with the numbers", async () => {
    await owner(A, 0.002);
    await tick(deps(fakeChain(new Map([[A.vault, wallet(A.vault)]]))));
    const evalRow = (await events()).find((r) => r.kind === "card_eval")!;
    expect(evalRow).toMatchObject({ status: "skip", detail: { outcome: "no_trigger", trigger: { changePct: null, pass: false } } });
    expect((await events()).find((r) => r.kind === "tick_end")).toMatchObject({ detail: { cardsEvaluated: 1, triggers: 0, decisions: 0 } });
  });

  it("a failed vault read is an owner-scoped vault_read fail and error, and a global tick_end with only the category", async () => {
    await owner(A, 0.002);
    await seedRise();
    await tick(deps(fakeChain(new Map([[A.vault, new Error("rpc request failed: HTTP 503")]]))));
    const rows = await events();
    expect(rows.find((r) => r.kind === "vault_read")).toMatchObject({ ownerAccountId: A.owner, status: "fail", detail: { category: "rpc" } });
    expect(rows.find((r) => r.kind === "error")).toMatchObject({ ownerAccountId: A.owner, detail: { category: "rpc", where: "vault", message: expect.stringContaining("HTTP 503") } });
    expect(rows.find((r) => r.kind === "tick_end")).toMatchObject({ ownerAccountId: null, detail: { error: "rpc" } });
    expectGlobalRowsAnonymous(rows, [A]);
  });

  it("a worker that finds the lock taken writes tick_start, lock skip and tick_end skip", async () => {
    const other = await db.pool.connect();
    try {
      await other.query("select pg_advisory_lock($1)", [TICK_LOCK_KEY]);
      await tick(deps(fakeChain(new Map())));
      await other.query("select pg_advisory_unlock($1)", [TICK_LOCK_KEY]);
    } finally {
      other.release();
    }
    const rows = await events();
    expect(rows.map((r) => [r.kind, r.status])).toEqual([
      ["tick_start", "ok"],
      ["lock", "skip"],
      ["tick_end", "skip"],
    ]);
  });

  it("a tick never fails because its events cannot be written", async () => {
    await owner(A, 0.002);
    await seedRise();
    await db.pool.query("DROP TABLE agent_events");
    const summary = await tick(deps(fakeChain(new Map([[A.vault, wallet(A.vault)]]))));
    expect(summary).toMatchObject({ vaultsRead: 1, error: null });
    expect(await db.db.select().from(schema.decisions)).toHaveLength(1);
    expect(logs.some((l) => l.startsWith("agent events not written"))).toBe(true);
  });

  it("prunes events older than 3 days at the start of a tick", async () => {
    const tickId = "6f9d2b4e-3c1a-4d5e-8f70-1a2b3c4d5e6f";
    await db.db.insert(schema.agentEvents).values([
      { tickId, kind: "tick_start", status: "ok", detail: {}, at: new Date(Date.now() - 4 * 86_400_000) },
      { tickId, kind: "tick_start", status: "ok", detail: {}, at: new Date(Date.now() - 2 * 86_400_000) },
    ]);
    await tick(deps(fakeChain(new Map())));
    const rows = await events();
    expect(rows.filter((r) => r.tickId === tickId)).toHaveLength(1);
    expect(rows.filter((r) => r.tickId !== tickId).map((r) => r.kind)).toEqual(["tick_start", "lock", "tick_end"]);
  });
});
