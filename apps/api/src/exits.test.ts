// Acceptance tests, docs/exits/contract.md §9 stage 6 (apps/api exits): §4 GET /exits, arm, dismiss, edit, habits.
// Fakes go through exitSources on a bare Fastify (test/exit-app.ts). Red until stage 6 (and stage 5 for the exit columns).
import { ruleKeyOf, type ExitPlan, type ExitVaultEvent } from "@alter/core";
import { schema } from "@alter/db";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHabitCache } from "./routes/habits.js";
import { addCharter, addExitCard, addVault, cardRow, exitApp, type ExitApp } from "./test/exit-app.js";
import { buySellHistory, harness, signIn, testAccount, TOKEN, tokenAddr } from "./test/helpers.js";

const TSLA = tokenAddr(0xb0b);
const alice = testAccount("exits-alice");
const bob = testAccount("exits-bob");
const carol = testAccount("exits-carol");

let x: ExitApp;
let cookies: Record<string, string>;
let vaults: Record<string, string>;

const send = (who: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  x.app.inject({ method, url, headers: { cookie: cookies[who]! }, payload: method === "GET" ? undefined : ((payload ?? {}) as object) });
const getExits = async (who: string) => {
  const res = await send(who, "GET", "/exits");
  expect(res.statusCode).toBe(200);
  return res.json() as { plans: ExitPlan[]; none: { tokenId: string; tokenSymbol: string; reason: string; text: string }[]; computedAt: string };
};
const arm = (who: string, token: string, body: Record<string, unknown>) => send(who, "POST", `/exits/${token}/arm`, body);

const buy = (block: number, token: string, wei: bigint, units: bigint): ExitVaultEvent => ({
  kind: "swapped",
  blockNumber: BigInt(block),
  logIndex: 0,
  txHash: `0x${block.toString(16).padStart(64, "0")}`,
  tokenOut: token,
  amountIn: wei,
  amountOut: units,
});

/** The S-PLAN holding (§8): 1 ETH bought 1000 units (decimals 0, avg 0.001), pool spot 0.001. */
function hold(vault: string, token: string, o: { symbol?: string; balance?: bigint; events?: ExitVaultEvent[]; pool?: { ethReserve: number; tokenReserve: number } | null } = {}) {
  x.world.events.set(vault, [...(x.world.events.get(vault) ?? []), ...(o.events ?? [buy(1, token, 10n ** 18n, 1000n)])]);
  const b = x.world.balances.get(vault) ?? new Map<string, bigint>();
  b.set(token, o.balance ?? 1000n);
  x.world.balances.set(vault, b);
  x.world.pools.set(token, o.pool === null ? null : { ...(o.pool ?? { ethReserve: 100, tokenReserve: 100_000 }), symbol: o.symbol ?? "tAAPL", decimals: 0 });
}

beforeEach(async () => {
  x = await exitApp();
  x.chain.symbols.set(TSLA, "tTSLA");
  cookies = { alice: await signIn(x.app, alice), bob: await signIn(x.app, bob), carol: await signIn(x.app, carol) };
  vaults = { alice: await addVault(x, alice), bob: await addVault(x, bob) };
  await addCharter(x, alice.accountId);
  await addCharter(x, bob.accountId);
});
afterEach(async () => {
  clearHabitCache();
  vi.useRealTimers();
  await x.close();
});

describe("GET /exits", () => {
  it("another owner's session sees only its own plans", async () => {
    hold(vaults.alice!, TOKEN);
    hold(vaults.bob!, TSLA, { symbol: "tTSLA" });
    expect((await getExits("alice")).plans.map((p) => p.tokenId)).toEqual([TOKEN]);
    expect((await getExits("bob")).plans.map((p) => p.tokenId)).toEqual([TSLA]);
    expect((await x.app.inject({ method: "GET", url: "/exits" })).statusCode).toBe(401);
  });

  it("no vault → empty lists", async () => {
    const r = await getExits("carol");
    expect(r.plans).toEqual([]);
    expect(r.none).toEqual([]);
    expect(Number.isNaN(Date.parse(r.computedAt))).toBe(false);
  });

  it("a plan carries the S-PLAN numbers, stop_loss first", async () => {
    hold(vaults.alice!, TOKEN);
    const [p] = (await getExits("alice")).plans;
    expect(p).toMatchObject({ tokenId: TOKEN, tokenSymbol: "tAAPL", heldUnits: "1000", basis: "default", floorPct: 1.8 });
    expect(p!.legs.map((l) => [l.leg, l.linePct, l.sellPct])).toEqual([
      ["stop_loss", -6, 25],
      ["take_profit", 4, 25],
    ]);
  });

  it("per-leg filtering: armed, pending_allow, owner-paused count; self-paused does not", async () => {
    hold(vaults.alice!, TOKEN);
    const legsNow = async () => (await getExits("alice")).plans.find((p) => p.tokenId === TOKEN)?.legs.map((l) => l.leg) ?? null;

    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit", { status: "armed" });
    expect(await legsNow()).toEqual(["stop_loss"]);
    await x.db.db.update(schema.cards).set({ status: "pending_allow" }).where(eq(schema.cards.id, tp.id));
    expect(await legsNow()).toEqual(["stop_loss"]);
    await x.db.db.update(schema.cards).set({ status: "paused" }).where(eq(schema.cards.id, tp.id));
    expect(await legsNow()).toEqual(["stop_loss"]);
    // Paused by the worker (status_note set): the leg is offered again.
    await x.db.db.execute(sql`update cards set status_note = ${"Paused: you hold no tAAPL now."} where id = ${tp.id}`);
    expect(await legsNow()).toEqual(["stop_loss", "take_profit"]);

    // Both legs present: the token is in neither list.
    await x.db.db.execute(sql`update cards set status = 'armed', status_note = null where id = ${tp.id}`);
    await addExitCard(x, alice.accountId, TOKEN, "stop_loss", { status: "armed" });
    const r = await getExits("alice");
    expect(r.plans).toEqual([]);
    expect(r.none).toEqual([]);
  });

  it("each none reason with its text", async () => {
    const T_BAN = tokenAddr(0xba1);
    const T_MISS = tokenAddr(0xba2);
    const T_UNK = tokenAddr(0xba3);
    const T_NOPRICE = tokenAddr(0xba4);
    const T_TINY = tokenAddr(0xba5);
    await x.db.db.update(schema.charters).set({ bannedTokens: [T_BAN] }).where(eq(schema.charters.ownerAccountId, alice.accountId));
    hold(vaults.alice!, T_BAN, { symbol: "tBAN" });
    hold(vaults.alice!, T_MISS, { symbol: "tMISS", balance: 999n });
    hold(vaults.alice!, T_UNK, { symbol: "tUNK", balance: 2001n });
    hold(vaults.alice!, T_NOPRICE, { symbol: "tNOP", pool: { ethReserve: 0, tokenReserve: 100_000 } });
    // 10 units at 0.001 ETH: worth 0.00001 ETH, under 0.00005 at both lines.
    hold(vaults.alice!, T_TINY, { symbol: "tTINY", balance: 10n, events: [buy(1, T_TINY, 10n ** 16n, 10n)], pool: { ethReserve: 100, tokenReserve: 100_000 } });
    const { plans, none } = await getExits("alice");
    expect(plans).toEqual([]);
    const byToken = Object.fromEntries(none.map((n) => [n.tokenId, n]));
    expect(byToken[T_BAN]).toEqual({ tokenId: T_BAN, tokenSymbol: "tBAN", reason: "banned", text: "Your Charter bans tBAN, so Alter offers no exit plan for it." });
    expect(byToken[T_MISS]).toEqual({
      tokenId: T_MISS,
      tokenSymbol: "tMISS",
      reason: "missing_units",
      text: "Not selling tMISS: the vault holds 999 but its trades add up to 1000. Some tMISS left the vault in a way Alter can't see, so it can't tell what you paid.",
    });
    expect(byToken[T_UNK]).toEqual({
      tokenId: T_UNK,
      tokenSymbol: "tUNK",
      reason: "unknown_cost",
      text: "Not selling tUNK: only 1000 of your 2001 tUNK came from Alter's trades, so what you paid is unknown.",
    });
    expect(byToken[T_NOPRICE]).toEqual({ tokenId: T_NOPRICE, tokenSymbol: "tNOP", reason: "no_price", text: "Alter can't read a price for tNOP right now." });
    expect(byToken[T_TINY]).toMatchObject({ reason: "no_legs" });
    expect(byToken[T_TINY]!.text).toBe(
      "Your whole tTINY holding is worth under 0.00005 ETH at the stop loss line, so there is no stop loss. Your whole tTINY holding is worth under 0.00005 ETH at the take profit line, so there is no take profit.",
    );
    // no_holding is never listed.
    expect(none.map((n) => n.reason)).not.toContain("no_holding");
  });

  it("fail closed: balance < held → missing_units, no plan", async () => {
    hold(vaults.alice!, TOKEN, { balance: 500n });
    const r = await getExits("alice");
    expect(r.plans).toEqual([]);
    expect(r.none).toEqual([expect.objectContaining({ tokenId: TOKEN, reason: "missing_units" })]);
  });

  it("a token with FIFO lots but balance 0 is in neither list", async () => {
    hold(vaults.alice!, TOKEN, { balance: 0n });
    const r = await getExits("alice");
    expect(r.plans).toEqual([]);
    expect(r.none).toEqual([]);
  });

  it("X/Y cache: second call within 10 min makes 0 syncMoves calls; at 10 min + 1 ms makes 1", async () => {
    hold(vaults.alice!, TOKEN);
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = Date.parse("2026-12-13T10:00:00.000Z");
    vi.setSystemTime(t0);
    await getExits("alice");
    expect(x.world.syncCalls).toHaveLength(1);
    vi.setSystemTime(t0 + 9 * 60_000);
    await getExits("alice");
    expect(x.world.syncCalls).toHaveLength(1);
    vi.setSystemTime(t0 + 10 * 60_000 + 1);
    await getExits("alice");
    expect(x.world.syncCalls).toHaveLength(2);
  });

  it("a failed syncMoves is not cached", async () => {
    hold(vaults.alice!, TOKEN);
    x.world.syncError = new Error("rpc down");
    const first = await getExits("alice");
    expect(first.plans[0]).toMatchObject({ basis: "default", move: null });
    x.world.syncError = null;
    await getExits("alice");
    expect(x.world.syncCalls).toHaveLength(2);
  });

  it("withdrawals not scanned yet: cost_pending for every held token, never missing_units; arm and re-arm → 409 with that text", async () => {
    const PENDING = "Alter is still reading this vault's past withdrawals, so it can't tell yet what you paid for tAAPL. Try again in a minute.";
    // A balance under FIFO held would be missing_units, but the backfill has not run: the gap may be a stored-later withdrawal.
    hold(vaults.alice!, TOKEN, { balance: 500n });
    hold(vaults.alice!, TSLA, { symbol: "tTSLA" });
    x.world.unscanned.add(vaults.alice!);
    const r = await getExits("alice");
    expect(r.plans).toEqual([]);
    expect(r.none).toHaveLength(2);
    expect(r.none.map((n) => n.reason)).toEqual(["cost_pending", "cost_pending"]);
    expect(r.none.find((n) => n.tokenId === TOKEN)!.text).toBe(PENDING);
    expect(r.none.find((n) => n.tokenId === TSLA)!.text).toBe(PENDING.replace("tAAPL", "tTSLA"));

    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe(PENDING);

    // Re-arming a paused exit card waits for the backfill too, and changes nothing.
    const sl = await addExitCard(x, alice.accountId, TSLA, "stop_loss", { status: "paused" });
    const again = await send("alice", "PATCH", `/cards/${sl.id}/status`, { status: "armed" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe(PENDING.replace("tAAPL", "tTSLA"));
    expect((await cardRow(x, sl.id))!.status).toBe("paused");

    // Once scanned, the real reason shows.
    x.world.unscanned.delete(vaults.alice!);
    expect((await getExits("alice")).none.find((n) => n.tokenId === TOKEN)).toMatchObject({ reason: "missing_units" });
  });
});

describe("GET /exits latency (§4.1 budget, fake sources that wait)", () => {
  const SLOW = [0xc01, 0xc02, 0xc03, 0xc04].map((n) => tokenAddr(n));
  const timed = async () => {
    const t0 = performance.now();
    const r = await getExits("alice");
    return { r, ms: performance.now() - t0 };
  };

  it("cold < 6 s with 4 slow tokens (parallel); warm < 1.5 s", async () => {
    SLOW.forEach((t, i) => hold(vaults.alice!, t, { symbol: `tS${i}` }));
    // One after the other this is 4 × (0.3 + 1.5) = 7.2 s.
    x.world.delays = { pool: 300, syncMoves: 1500 };
    const cold = await timed();
    expect(cold.r.plans).toHaveLength(4);
    expect(cold.ms).toBeLessThan(6000);
    // X/Y cached for 10 min: only the pools are read again.
    const warm = await timed();
    expect(warm.r.plans).toHaveLength(4);
    expect(warm.ms).toBeLessThan(1500);
    expect(x.world.syncCalls).toHaveLength(4);
  }, 30_000);

  it("a syncMoves over 5 s gives basis default, within the cold budget", async () => {
    hold(vaults.alice!, TOKEN);
    x.world.delays = { pool: 0, syncMoves: 7000 };
    const slow = await timed();
    expect(slow.r.plans[0]).toMatchObject({ basis: "default", move: null });
    expect(slow.ms).toBeGreaterThanOrEqual(4900);
    expect(slow.ms).toBeLessThan(6000);
    // Not cached: the next read asks again.
    x.world.delays = { pool: 0, syncMoves: 0 };
    await getExits("alice");
    expect(x.world.syncCalls).toHaveLength(2);
  }, 30_000);
});

describe("POST /exits/:token/arm", () => {
  it("both legs arm with the same share: 2 parts, 1 call, no 409", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await arm("alice", TOKEN, { legs: ["stop_loss", "take_profit"] });
    expect(res.statusCode).toBe(201);
    const { parts } = res.json();
    expect(parts).toHaveLength(2);
    expect(parts.map((p: { card: { exit: { leg: string } } }) => p.card.exit.leg)).toEqual(["stop_loss", "take_profit"]);
    expect(parts.map((p: { card: { status: string } }) => p.card.status)).toEqual(["pending_allow", "pending_allow"]);
    expect(parts[0].calls).toHaveLength(1);
    expect(parts[0].calls[0]).toMatchObject({ fn: "setTokenAllowed" });
    expect(parts[1].calls).toEqual([]);
    expect(parts[0].card.conditions).toEqual({ costChangePct: -6, minMinutesSinceLastTrade: 5, maxExposurePct: 0 });
    expect(parts[1].card.action).toEqual({ side: "sell", tokenOut: TOKEN, sellPct: 25 });
    expect(parts[0].card.tokenSymbol).toBe("tAAPL");
    // After the signature, both confirm: same share, different legs, so neither is a copy of the other.
    x.chain.allow(vaults.alice!, TOKEN);
    for (const p of parts) expect((await send("alice", "POST", `/cards/${p.card.id}/confirm`, { txIds: [] })).statusCode).toBe(200);
    const statuses = await x.db.db.select({ status: schema.cards.status }).from(schema.cards).where(eq(schema.cards.ownerAccountId, alice.accountId));
    expect(statuses.map((s) => s.status)).toEqual(["armed", "armed"]);
  });

  it("both legs on an allowed token arm at once, 0 calls", async () => {
    hold(vaults.alice!, TOKEN);
    x.chain.allow(vaults.alice!, TOKEN);
    const res = await arm("alice", TOKEN, { legs: ["take_profit", "stop_loss"] });
    expect(res.statusCode).toBe(201);
    const { parts } = res.json();
    expect(parts.map((p: { card: { status: string; exit: { leg: string } } }) => [p.card.exit.leg, p.card.status])).toEqual([
      ["take_profit", "armed"],
      ["stop_loss", "armed"],
    ]);
    expect(parts.flatMap((p: { calls: unknown[] }) => p.calls)).toEqual([]);
    const row = await cardRow(x, parts[0].card.id);
    expect(row).toMatchObject({ exit: { leg: "take_profit" }, exit_latched: false, exit_line_eth: null, exit_clear_eth: null, exit_latch_block: null, status_note: null });
  });

  it("one leg, then the other", async () => {
    hold(vaults.alice!, TOKEN);
    x.chain.allow(vaults.alice!, TOKEN);
    expect((await arm("alice", TOKEN, { legs: ["take_profit"] })).statusCode).toBe(201);
    expect((await getExits("alice")).plans[0]!.legs.map((l) => l.leg)).toEqual(["stop_loss"]);
    expect((await arm("alice", TOKEN, { legs: ["stop_loss"] })).statusCode).toBe(201);
    expect((await getExits("alice")).plans).toEqual([]);
  });

  it("a present leg → 409", async () => {
    hold(vaults.alice!, TOKEN);
    await addExitCard(x, alice.accountId, TOKEN, "take_profit");
    const res = await arm("alice", TOKEN, { legs: ["take_profit", "stop_loss"] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("Your tAAPL take profit card is already on.");
  });

  it("banned → 409", async () => {
    hold(vaults.alice!, TOKEN);
    await x.db.db.update(schema.charters).set({ bannedTokens: [TOKEN] }).where(eq(schema.charters.ownerAccountId, alice.accountId));
    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("Your Charter bans this stock. Take it off the banned list first.");
  });

  it("no holding → 404", async () => {
    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("You hold no tAAPL in your vault, so there is no exit plan to arm.");
  });

  it("a none reason → 409 with its text", async () => {
    hold(vaults.alice!, TOKEN, { balance: 500n });
    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe(
      "Not selling tAAPL: the vault holds 500 but its trades add up to 1000. Some tAAPL left the vault in a way Alter can't see, so it can't tell what you paid.",
    );
  });

  it("a bad body → 400", async () => {
    hold(vaults.alice!, TOKEN);
    for (const body of [{ legs: [] }, { legs: ["stop_loss", "stop_loss"] }, { legs: ["sideways"] }, { legs: ["stop_loss"], lineEth: 1 }]) {
      expect((await arm("alice", TOKEN, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it("each edit bound → 400 with its message", async () => {
    hold(vaults.alice!, TOKEN);
    const both = ["stop_loss", "take_profit"];
    const cases: [Record<string, number>, string][] = [
      [{ takeProfitPct: 1.5 }, "Take profit must be at least 1.8% above what you paid: below that, the fees and slippage eat the gain."],
      [{ takeProfitPct: 201 }, "Take profit can be at most 200% above what you paid."],
      [{ stopLossPct: 1 }, "Stop loss must be between 2% and 50% below what you paid."],
      [{ stopLossPct: 51 }, "Stop loss must be between 2% and 50% below what you paid."],
      [{ sellPct: 30.5 }, "The share to sell must be a whole number from 1% to 100%."],
    ];
    for (const [edits, msg] of cases) {
      const res = await arm("alice", TOKEN, { legs: both, edits });
      expect(res.statusCode, JSON.stringify(edits)).toBe(400);
      expect(res.json().error).toBe(msg);
    }
    expect(await x.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("edit for a leg not armed → 400", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await arm("alice", TOKEN, { legs: ["take_profit"], edits: { stopLossPct: 8 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("stopLossPct changes the stop loss, which you are not arming.");
  });

  it("edits inside the bounds are used on the cards", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await arm("alice", TOKEN, { legs: ["stop_loss", "take_profit"], edits: { takeProfitPct: 10, stopLossPct: 8, sellPct: 40 } });
    expect(res.statusCode).toBe(201);
    const { parts } = res.json();
    expect(parts.map((p: { card: { conditions: { costChangePct: number }; action: { sellPct: number } } }) => [p.card.conditions.costChangePct, p.card.action.sellPct])).toEqual([
      [-8, 40],
      [10, 40],
    ]);
  });

  it("pastLine → 409 without confirmSellNow, 201 with it", async () => {
    hold(vaults.alice!, TOKEN, { pool: { ethReserve: 93, tokenReserve: 100_000 } });
    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once. Tap Sell now and arm to go ahead.",
      pastLine: "stop_loss",
    });
    expect(await x.db.db.select().from(schema.cards)).toEqual([]);
    expect((await arm("alice", TOKEN, { legs: ["stop_loss"], confirmSellNow: true })).statusCode).toBe(201);
  });

  it("confirm of a pending_allow leg that is now past its line needs confirmSellNow", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await arm("alice", TOKEN, { legs: ["stop_loss"] });
    expect(res.statusCode).toBe(201);
    const id = res.json().parts[0].card.id as string;
    expect(res.json().parts[0].card.status).toBe("pending_allow");
    // While the owner signs, the price falls 7% under what was paid: arming now would sell at once.
    x.world.pools.set(TOKEN, { ethReserve: 93, tokenReserve: 100_000, symbol: "tAAPL", decimals: 0 });
    x.chain.allow(vaults.alice!, TOKEN);
    const quiet = await send("alice", "POST", `/cards/${id}/confirm`, { txIds: [] });
    expect(quiet.statusCode).toBe(409);
    expect(quiet.json()).toEqual({
      error: "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once. Tap Sell now and arm to go ahead.",
      pastLine: "stop_loss",
    });
    expect((await cardRow(x, id))!.status).toBe("pending_allow");
    const ok = await send("alice", "POST", `/cards/${id}/confirm`, { txIds: [], confirmSellNow: true });
    expect(ok.statusCode).toBe(200);
    expect((await cardRow(x, id))!.status).toBe("armed");
  });

  it("MAX_ARMED_CARDS: 9 armed and 2 legs → 409", async () => {
    hold(vaults.alice!, TOKEN);
    x.chain.allow(vaults.alice!, TOKEN);
    for (let i = 0; i < 9; i++) {
      await x.db.db.insert(schema.cards).values({
        ownerAccountId: alice.accountId,
        sourceText: `card ${i}`,
        conditions: { priceChangePct: -(i + 1), windowMin: 30, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
        action: { tokenOut: TSLA, sizeAmount: 0.001 },
        status: "armed",
      });
    }
    const res = await arm("alice", TOKEN, { legs: ["stop_loss", "take_profit"] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("You can have 10 cards on at once. Arming 2 needs 2 free; 1 left. Pause one first.");
    expect(await x.db.db.select().from(schema.cards)).toHaveLength(9);
  });
});

describe("POST /exits/:token/dismiss", () => {
  it("dismiss, then a later buy brings the plan back", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await send("alice", "POST", `/exits/${TOKEN}/dismiss`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ dismissed: { tokenId: TOKEN, lastBuy: { block: "1", logIndex: 0 } } });
    expect((await getExits("alice")).plans).toEqual([]);
    // Another buy of the token: a newer lastBuy than the dismissal.
    x.world.events.get(vaults.alice!)!.push(buy(7, TOKEN, 10n ** 17n, 100n));
    x.world.balances.get(vaults.alice!)!.set(TOKEN, 1100n);
    const back = await getExits("alice");
    expect(back.plans.map((p) => [p.tokenId, p.lastBuy])).toEqual([[TOKEN, { block: "7", logIndex: 0 }]]);
  });

  it("dismiss with no plan → 404", async () => {
    const res = await send("alice", "POST", `/exits/${TOKEN}/dismiss`);
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("You hold no tAAPL in your vault, so there is no exit plan to arm.");
  });

  it("dismiss: a none reason → 409 with its text; both legs on → 409 Nothing to dismiss", async () => {
    // Held, but the balance is under what the trades add up to: missing_units, not "you hold no tAAPL".
    hold(vaults.alice!, TOKEN, { balance: 500n });
    const none = await send("alice", "POST", `/exits/${TOKEN}/dismiss`);
    expect(none.statusCode).toBe(409);
    expect(none.json().error).toBe(
      "Not selling tAAPL: the vault holds 500 but its trades add up to 1000. Some tAAPL left the vault in a way Alter can't see, so it can't tell what you paid.",
    );
    // A fair holding with both legs already on.
    x.world.balances.get(vaults.alice!)!.set(TOKEN, 1000n);
    await addExitCard(x, alice.accountId, TOKEN, "take_profit");
    await addExitCard(x, alice.accountId, TOKEN, "stop_loss");
    const both = await send("alice", "POST", `/exits/${TOKEN}/dismiss`);
    expect(both.statusCode).toBe(409);
    expect(both.json().error).toBe("Nothing to dismiss: both lines are on.");
    expect((await x.db.db.execute(sql`select 1 from exit_dismissals`)).rows).toEqual([]);
  });
});

describe("POST /cards/:id/edit on exit cards", () => {
  const edit = (id: string, body: Record<string, unknown>) => send("alice", "POST", `/cards/${id}/edit`, body);

  it("edit: cost card keeps its sign; priceChangePct on a cost card → 400; costChangePct on a window card → 400; latch columns reset; exit unchanged", async () => {
    const sl = await addExitCard(x, alice.accountId, TOKEN, "stop_loss", { latched: true, statusNote: "old note" });
    const ok = await edit(sl.id, { costChangePct: 9, sizeAmount: 30, minMinutesSinceLastTrade: 10 });
    expect(ok.statusCode).toBe(200);
    const after = await cardRow(x, sl.id);
    expect(after).toMatchObject({
      conditions: { costChangePct: -9, minMinutesSinceLastTrade: 10, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: TOKEN, sellPct: 30 },
      exit: { leg: "stop_loss" },
      exit_latched: false,
      exit_line_eth: null,
      exit_clear_eth: null,
      exit_latch_block: null,
      status_note: null,
    });
    expect((after!.conditions as Record<string, unknown>).priceChangePct).toBeUndefined();
    expect((after!.conditions as Record<string, unknown>).windowMin).toBeUndefined();

    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit");
    await edit(tp.id, { costChangePct: -12, sizeAmount: 25, minMinutesSinceLastTrade: 5 });
    expect((await cardRow(x, tp.id))!.conditions).toMatchObject({ costChangePct: 12 });

    const wrong = await edit(sl.id, { priceChangePct: 2, sizeAmount: 25, minMinutesSinceLastTrade: 5 });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe("This card sells on what you paid, not on a move in a time window.");

    const [win] = await x.db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: alice.accountId,
        sourceText: "Made by you: x",
        conditions: { priceChangePct: -1, windowMin: 30, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
        action: { tokenOut: TOKEN, sizeAmount: 0.001 },
        status: "armed",
      })
      .returning();
    const wrong2 = await edit(win!.id, { costChangePct: 4, sizeAmount: 0.001, minMinutesSinceLastTrade: 5 });
    expect(wrong2.statusCode).toBe(400);
    expect(wrong2.json().error).toBe("This card fires on a move within 30 minutes, not on what you paid.");
    // Both, or neither, of the two triggers: refused.
    expect((await edit(win!.id, { priceChangePct: -1, costChangePct: 4, sizeAmount: 0.001, minMinutesSinceLastTrade: 5 })).statusCode).toBe(400);
    expect((await edit(win!.id, { sizeAmount: 0.001, minMinutesSinceLastTrade: 5 })).statusCode).toBe(400);
  });

  it("edit bounds on a cost card come from exitBoundIssues, with no plan for the token", async () => {
    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit");
    const low = await edit(tp.id, { costChangePct: 1, sizeAmount: 25, minMinutesSinceLastTrade: 5 });
    expect(low.statusCode).toBe(400);
    expect(low.json().error).toBe("Take profit must be at least 1.8% above what you paid: below that, the fees and slippage eat the gain.");
    const share = await edit(tp.id, { costChangePct: 4, sizeAmount: 30.5, minMinutesSinceLastTrade: 5 });
    expect(share.statusCode).toBe(400);
    expect(share.json().error).toBe("The share to sell must be a whole number from 1% to 100%.");
    // The floor comes from the latest Charter: 100 bps → 1.8, so 1.8 passes.
    expect((await edit(tp.id, { costChangePct: 1.8, sizeAmount: 25, minMinutesSinceLastTrade: 5 })).statusCode).toBe(200);
  });

  it("an edit that moves an armed line past the quote needs confirmSellNow; a paused card does not", async () => {
    // Quote ~7.5% under what was paid: a stop loss at 10% below does not sell, one at 6% below would sell at once.
    hold(vaults.alice!, TOKEN, { pool: { ethReserve: 93, tokenReserve: 100_000 } });
    const sl = await addExitCard(x, alice.accountId, TOKEN, "stop_loss", { pct: -10 });
    const past = await edit(sl.id, { costChangePct: 6, sizeAmount: 25, minMinutesSinceLastTrade: 5 });
    expect(past.statusCode).toBe(409);
    expect(past.json()).toEqual({
      error: "tAAPL is already 7.5% below what you paid: with this line the stop loss sells 25% at once. Tap Sell now and save to go ahead.",
      pastLine: "stop_loss",
    });
    expect((await cardRow(x, sl.id))!.conditions).toMatchObject({ costChangePct: -10 });
    // Not past the line: no confirmation needed.
    expect((await edit(sl.id, { costChangePct: 9, sizeAmount: 25, minMinutesSinceLastTrade: 5 })).statusCode).toBe(200);
    const ok = await edit(sl.id, { costChangePct: 6, sizeAmount: 25, minMinutesSinceLastTrade: 5, confirmSellNow: true });
    expect(ok.statusCode).toBe(200);
    expect((await cardRow(x, sl.id))!.conditions).toMatchObject({ costChangePct: -6 });
    // Paused: nothing sells until it is turned back on, and that is checked then.
    await x.db.db.update(schema.cards).set({ status: "paused" }).where(eq(schema.cards.id, sl.id));
    expect((await edit(sl.id, { costChangePct: 5, sizeAmount: 25, minMinutesSinceLastTrade: 5 })).statusCode).toBe(200);
  });
});

describe("POST /cards refuses cost cards", () => {
  it("costChangePct on POST /cards → 400 with its sentence; nothing saved", async () => {
    hold(vaults.alice!, TOKEN);
    const res = await send("alice", "POST", "/cards", {
      sourceText: "Made by you: sell at 4% above what I paid",
      conditions: { costChangePct: 4, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: TOKEN, sellPct: 25 },
      confirmed: true,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("A card that sells against what you paid comes only from an exit plan. Arm it under When to sell.");
    expect(await x.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("costChangePct on POST /cards with once: true → the same 400", async () => {
    // Watch's one-shot path posts the same body with once: true (docs/watch/contract.md); a cost card never gets once.
    hold(vaults.alice!, TOKEN);
    const res = await send("alice", "POST", "/cards", {
      sourceText: "Made by you: sell at 4% above what I paid",
      conditions: { costChangePct: 4, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: TOKEN, sellPct: 25 },
      confirmed: true,
      once: true,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("A card that sells against what you paid comes only from an exit plan. Arm it under When to sell.");
    expect(await x.db.db.select().from(schema.cards)).toEqual([]);
  });
});

describe("re-arming an exit card (PATCH /cards/:id/status)", () => {
  const setStatus = (id: string, body: Record<string, unknown>) => send("alice", "PATCH", `/cards/${id}/status`, body);

  it("re-arm with a second armed leg of the same kind → 409, not 500", async () => {
    hold(vaults.alice!, TOKEN);
    const old = await addExitCard(x, alice.accountId, TOKEN, "take_profit", { status: "paused", statusNote: "Paused: you hold no tAAPL now." });
    // A new take profit with other numbers, armed after a re-buy: sameRule does not match it.
    await addExitCard(x, alice.accountId, TOKEN, "take_profit", { status: "armed", pct: 10 });
    const res = await setStatus(old.id, { status: "armed" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("Your tAAPL take profit card is already on.");
    expect((await cardRow(x, old.id))!.status).toBe("paused");
  });

  it("re-arm clears status_note and the latch columns", async () => {
    hold(vaults.alice!, TOKEN);
    const old = await addExitCard(x, alice.accountId, TOKEN, "take_profit", { status: "paused", statusNote: "Paused: you hold no tAAPL now.", latched: true });
    const res = await setStatus(old.id, { status: "armed" });
    expect(res.statusCode).toBe(200);
    expect(await cardRow(x, old.id)).toMatchObject({
      status: "armed",
      status_note: null,
      exit_latched: false,
      exit_line_eth: null,
      exit_clear_eth: null,
      exit_latch_block: null,
      exit: { leg: "take_profit" },
    });
  });

  it("re-arm past the line needs confirmSellNow", async () => {
    hold(vaults.alice!, TOKEN, { pool: { ethReserve: 93, tokenReserve: 100_000 } });
    const sl = await addExitCard(x, alice.accountId, TOKEN, "stop_loss", { status: "paused" });
    const res = await setStatus(sl.id, { status: "armed" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once. Tap Sell now and arm to go ahead.",
      pastLine: "stop_loss",
    });
    expect((await cardRow(x, sl.id))!.status).toBe("paused");
    expect((await setStatus(sl.id, { status: "armed", confirmSellNow: true })).statusCode).toBe(200);
    expect((await cardRow(x, sl.id))!.status).toBe("armed");
  });

  it("pausing an exit card needs no check and keeps its columns", async () => {
    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit", { latched: true });
    expect((await setStatus(tp.id, { status: "paused" })).statusCode).toBe(200);
    expect(await cardRow(x, tp.id)).toMatchObject({ status: "paused", exit_latched: true, exit_line_eth: 0.001, exit_clear_eth: 0.000995, status_note: null });
  });

  it("pausing a fail-closed exit card clears its note, so its leg is not offered again", async () => {
    hold(vaults.alice!, TOKEN);
    // Armed, with the worker's fail-closed note (§3.5): it still counts as present.
    const tp = await addExitCard(x, alice.accountId, TOKEN, "take_profit", {
      statusNote: "Not selling tAAPL: only 1000 of your 2001 tAAPL came from Alter's trades, so what you paid is unknown.",
    });
    expect((await setStatus(tp.id, { status: "paused" })).statusCode).toBe(200);
    expect(await cardRow(x, tp.id)).toMatchObject({ status: "paused", status_note: null });
    // Owner-paused: the take profit is present, so only the stop loss is offered.
    expect((await getExits("alice")).plans[0]!.legs.map((l) => l.leg)).toEqual(["stop_loss"]);
    // And turning it back on works: no second take profit was offered or armed.
    expect((await setStatus(tp.id, { status: "armed" })).statusCode).toBe(200);
  });
});

describe("habits and exit cards", () => {
  // Regression guard only (§4.4): isNotNull(cards.habit) already keeps exit cards out, so this is green without stage-6 code.
  it("/habits/reject and replaceHabit leave an armed stop loss armed", async () => {
    const sl = await addExitCard(x, alice.accountId, TOKEN, "stop_loss");
    // dipHistory(8) gives alice a buy habit on TOKEN.
    expect((await send("alice", "POST", "/habits/reject", { token: TOKEN, side: "buy" })).statusCode).toBe(201);
    expect((await cardRow(x, sl.id))!.status).toBe("armed");
    // Arming the habit (replaceHabit) also leaves it armed.
    const habits = (await send("alice", "GET", `/habits?account=${alice.accountId}`)).json().habits;
    const found = habits.find((hb: { habit: { token: string; side?: string } }) => hb.habit.token === TOKEN && (hb.habit.side ?? "buy") === "buy");
    x.chain.allow(vaults.alice!, TOKEN);
    const armed = await send("alice", "POST", "/habits/arm", { token: TOKEN, side: "buy", evidenceHash: found.evidenceHash });
    expect(armed.statusCode).toBe(201);
    expect((await cardRow(x, sl.id))!.status).toBe("armed");
  });

  it("FoundHabit.exit only for the owner, only on buy habits; a readExits throw gives null", async () => {
    await x.close();
    x = await exitApp({ history: async () => buySellHistory(8) });
    cookies = { alice: await signIn(x.app, alice), bob: await signIn(x.app, bob) };
    vaults = { alice: await addVault(x, alice) };
    await addCharter(x, alice.accountId);
    hold(vaults.alice!, TOKEN);

    const mine = (await send("alice", "GET", `/habits?account=${alice.accountId}`)).json().habits as { habit: { side?: string }; exit?: ExitPlan | null }[];
    const buyHabit = mine.find((hb) => (hb.habit.side ?? "buy") === "buy")!;
    const sellHabit = mine.find((hb) => hb.habit.side === "sell")!;
    expect(buyHabit.exit).toMatchObject({ tokenId: TOKEN, tokenSymbol: "tAAPL" });
    expect(sellHabit.exit ?? null).toBeNull();

    clearHabitCache();
    const theirs = (await send("bob", "GET", `/habits?account=${alice.accountId}`)).json().habits as { exit?: ExitPlan | null }[];
    expect(theirs.length).toBeGreaterThan(0);
    for (const hb of theirs) expect(hb.exit ?? null).toBeNull();

    clearHabitCache();
    x.world.eventsError = new Error("db down");
    const res = await send("alice", "GET", `/habits?account=${alice.accountId}`);
    expect(res.statusCode).toBe(200);
    const again = res.json().habits.find((hb: { habit: { side?: string } }) => (hb.habit.side ?? "buy") === "buy");
    expect(again).toHaveProperty("exit", null);
  });
});

describe("unchanged and boot", () => {
  it("ruleKeyOf unchanged for window cards", () => {
    const rule = { conditions: { priceChangePct: -0.5, windowMin: 30, minMinutesSinceLastTrade: 10, maxExposurePct: 20 }, action: { tokenOut: TOKEN, sizeAmount: 0.002 } };
    expect(ruleKeyOf(rule)).toBe(`${TOKEN}|buy:0.002|-0.5|30|10|20`);
  });

  it("buildApp boots with exitRoutes", async () => {
    const h = await harness([carol]);
    try {
      const cookie = await signIn(h.app, carol);
      const res = await h.app.inject({ method: "GET", url: "/exits", headers: { cookie } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ plans: [], none: [] });
      expect((await h.app.inject({ method: "GET", url: "/exits" })).statusCode).toBe(401);
    } finally {
      await h.close();
    }
  });
});
