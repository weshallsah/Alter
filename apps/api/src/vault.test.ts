import { CallSchema, VaultResponseSchema } from "@alter/core";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { HttpError } from "./deps.js";
import { clearHabitCache } from "./routes/habits.js";
import { giveVault, harness, ownerCallData, SECRET, signIn, testAccount, TOKEN, tokenAddr, txHash, type Harness } from "./test/helpers.js";

const user = testAccount("t9101");
const OTHER_TOKEN = tokenAddr(0x2222);
const charterBody = { allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.003, dailyCapAmount: 0.01, maxSlippageBps: 100, statement: "Small trades only." };

let h: Harness;
let cookie: string;
beforeEach(async () => {
  clearHabitCache();
  h = await harness([user]);
  cookie = await signIn(h.app, user);
});
afterEach(() => h.close());

const post = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });
const makeVault = () => post("/vault", { perTradeLimit: 0.002, dailyCap: 0.01 });
async function shownHash(): Promise<string> {
  return (await h.app.inject({ method: "GET", url: `/habits?account=${user.accountId}`, headers: { cookie } })).json().habits[0].evidenceHash;
}

describe("POST /vault", () => {
  it("deploys with the agent for the user's EVM address, stores the vault and a first charter", async () => {
    const res = await makeVault();
    expect(res.statusCode).toBe(201);
    const body = VaultResponseSchema.parse(res.json());
    expect(body.calls).toEqual([]);
    expect(body.vault.ownerAccountId).toBe(user.accountId);
    expect(body.vault.ownerEvm).toBe(user.accountId);
    expect(body.vault.url).toBe(`https://sepolia.basescan.org/address/${body.vault.address}`);
    expect(body.deployTx).toBe(body.vault.deployTx);
    expect(h.chain.deploys).toEqual([{ owner: user.accountId, perTradeLimit: 2_000_000_000_000_000n, dailyCap: 10_000_000_000_000_000n }]);

    const charter = (await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter;
    expect(charter).toMatchObject({ version: 1, ownerAccountId: user.accountId, maxTradeAmount: 0.002, dailyCapAmount: 0.01, allowedTokens: [] });
    const me = (await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).json();
    expect(me.vault).toEqual({ ...body.vault, canSell: true });
  });

  it("is idempotent: a second call returns the same vault and deploys nothing", async () => {
    const first = (await makeVault()).json();
    const again = await makeVault();
    expect(again.statusCode).toBe(200);
    expect(again.json().vault).toEqual(first.vault);
    expect(h.chain.deploys).toHaveLength(1);
  });

  it("never deploys twice for a double click", async () => {
    const deploy = h.chain.ops.deployVault!;
    h.chain.ops.deployVault = async (input) => {
      await new Promise((r) => setTimeout(r, 50));
      return deploy(input);
    };
    const [a, b] = await Promise.all([makeVault(), makeVault()]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(h.chain.deploys).toHaveLength(1);
  });

  it("validates limits", async () => {
    expect((await post("/vault", { perTradeLimit: 0.005, dailyCap: 0.001 })).statusCode).toBe(400);
    expect((await post("/vault", { perTradeLimit: -1, dailyCap: 1 })).statusCode).toBe(400);
    expect(h.chain.deploys).toHaveLength(0);
  });

  it("saves nothing when the deploy fails", async () => {
    h.chain.ops.deployVault = async () => {
      throw new Error("relay said no");
    };
    const res = await makeVault();
    expect(res.statusCode).toBe(502);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("never deploys twice when two api processes get the same click", async () => {
    const second = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, secureCookies: false, chain: h.chain.ops });
    const deploy = h.chain.ops.deployVault!;
    h.chain.ops.deployVault = async (input) => {
      await new Promise((r) => setTimeout(r, 50));
      return deploy(input);
    };
    const body = { perTradeLimit: 0.002, dailyCap: 0.01 };
    const [a, b] = await Promise.all([makeVault(), second.inject({ method: "POST", url: "/vault", headers: { cookie }, payload: body })]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(h.chain.deploys).toHaveLength(1);
    await second.close();
  });

  it("refuses with 429 once the daily deploy budget is spent, counting every attempt, saved or not", async () => {
    const other = testAccount("t9102");
    const h2 = await harness([user, other], { maxDeploysPerDay: 2 });
    try {
      await h2.db.db.insert(schema.deployAttempts).values([
        { accountId: other.accountId, status: "saved" },
        { accountId: other.accountId, status: "failed" },
      ]);
      const res = await h2.app.inject({ method: "POST", url: "/vault", headers: { cookie: await signIn(h2.app, user) }, payload: { perTradeLimit: 0.002, dailyCap: 0.01 } });
      expect(res.statusCode).toBe(429);
      expect(res.json().error).toMatch(/already made 2 vaults in the last 24 hours/);
      expect(h2.chain.deploys).toHaveLength(0);
      await h2.db.db.update(schema.deployAttempts).set({ startedAt: new Date(Date.now() - 25 * 3_600_000) });
      const later = await h2.app.inject({ method: "POST", url: "/vault", headers: { cookie: await signIn(h2.app, user) }, payload: { perTradeLimit: 0.002, dailyCap: 0.01 } });
      expect(later.statusCode).toBe(201);
    } finally {
      await h2.close();
    }
  });

  it("records each attempt: saved with its contract, or failed when the deploy failed", async () => {
    h.chain.failNextDeploy("reverted");
    expect((await makeVault()).statusCode).toBe(502);
    const ok = (await makeVault()).json();
    const attempts = await h.db.db.select().from(schema.deployAttempts).orderBy(schema.deployAttempts.startedAt);
    expect(attempts.map((a) => [a.accountId, a.status, a.contractId])).toEqual([
      [user.accountId, "failed", null],
      [user.accountId, "saved", ok.vault.contractId],
    ]);
  });

  it("deploys outside any transaction: the budget lock is free and the pool is not held while the chain call runs", async () => {
    const deploy = h.chain.ops.deployVault!;
    let lockFree: boolean | undefined;
    h.chain.ops.deployVault = async (input) => {
      const { rows } = await h.db.pool.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock($1, 0) AS ok", [0x616c7477]);
      lockFree = rows[0]!.ok;
      expect(h.db.pool.totalCount - h.db.pool.idleCount).toBe(0);
      return deploy(input);
    };
    expect((await makeVault()).statusCode).toBe(201);
    expect(lockFree).toBe(true);
  });

  it("stores the deploy block, so later reads scan only from there", async () => {
    const res = await makeVault();
    expect(res.statusCode).toBe(201);
    const [row] = await h.db.db.select().from(schema.vaults);
    expect(row!.deployBlock).toBe(1n);
  });

  it("keeps a deployed but unsaved vault, and saves it on the next click without paying again", async () => {
    await h.db.db.insert(schema.vaults).values({ ownerAccountId: tokenAddr(0x1), ownerEvm: user.accountId, contractId: "x", address: "0x2", deployTx: "0x3" });
    expect((await makeVault()).statusCode).toBe(500);
    const [attempt] = await h.db.db.select().from(schema.deployAttempts);
    expect(attempt).toMatchObject({ status: "deployed", contractId: `0x${"ab".repeat(32)}` });
    expect(attempt!.address).toBe([...h.chain.vaults.values()][0]!.address);
    await h.db.db.delete(schema.vaults);
    const again = await makeVault();
    expect(again.statusCode).toBe(201);
    expect(again.json().vault.address).toBe(attempt!.address);
    expect(again.json().vault.deployTx).toBe(`0x${"ab".repeat(32)}`);
    expect(h.chain.deploys).toHaveLength(1);
  });

  it("does not spend the budget when the server cannot deploy at all", async () => {
    h.chain.ops.deployVault = async () => {
      throw new HttpError(503, "Vault deploys need DEPLOYER_KEY on the server.");
    };
    expect((await makeVault()).statusCode).toBe(503);
    expect(await h.db.db.select().from(schema.deployAttempts)).toEqual([]);
  });

  it("lets a new deploy start once a pending attempt is stale", async () => {
    await h.db.db.insert(schema.deployAttempts).values({ accountId: user.accountId, startedAt: new Date(Date.now() - 60_000) });
    expect((await makeVault()).statusCode).toBe(409);
    await h.db.db.update(schema.deployAttempts).set({ startedAt: new Date(Date.now() - 11 * 60_000) });
    expect((await makeVault()).statusCode).toBe(201);
  });

  it("reads MAX_DEPLOYS_PER_DAY from the environment", async () => {
    process.env.MAX_DEPLOYS_PER_DAY = "0";
    try {
      expect((await makeVault()).statusCode).toBe(429);
    } finally {
      delete process.env.MAX_DEPLOYS_PER_DAY;
    }
    expect((await makeVault()).statusCode).toBe(201);
  });

  it("logs the deployed vault before saving it, so a failed save can be recovered", async () => {
    const lines: string[] = [];
    const info = vi.spyOn(h.app.log, "info").mockImplementation((...args: unknown[]) => void lines.push(JSON.stringify(args, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
    const error = vi.spyOn(h.app.log, "error").mockImplementation(() => {});
    // Another row already holds this owner's address, so the insert fails after the deploy.
    await h.db.db.insert(schema.vaults).values({ ownerAccountId: tokenAddr(0x1), ownerEvm: user.accountId, contractId: "x", address: "0x2", deployTx: "0x3" });
    const res = await makeVault();
    info.mockRestore();
    error.mockRestore();
    expect(res.statusCode).toBe(500);
    const deployed = h.chain.deploys.length;
    expect(deployed).toBe(1);
    const contractId = [...h.chain.vaults.values()][0]!.address;
    expect(res.json().error).toContain(contractId);
    expect(lines.some((l) => l.includes(contractId) && l.includes("vault deployed"))).toBe(true);
    expect(await h.db.db.select().from(schema.vaults).where(eq(schema.vaults.ownerAccountId, user.accountId))).toEqual([]);
  });
});

describe("arming a habit", () => {
  it("needs a vault first", async () => {
    const res = await post("/habits/arm", { token: TOKEN, evidenceHash: "x" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/vault/);
  });

  it("returns setTokenAllowed to sign, waits as pending_allow, and arms only once the chain allows the token", async () => {
    const vault = (await makeVault()).json().vault;
    const arm = await post("/habits/arm", { token: TOKEN, evidenceHash: await shownHash(), edit: { sizeAmount: 0.0015 } });
    expect(arm.statusCode).toBe(201);
    const { card, calls } = arm.json();
    expect(card.status).toBe("pending_allow");
    expect(card.ownerAccountId).toBe(user.accountId);
    expect(card.action).toEqual({ tokenOut: TOKEN, sizeAmount: 0.0015 });
    expect(calls).toEqual([
      { contractId: vault.address, fn: "setTokenAllowed", args: [TOKEN, true], gas: 100_000, label: `Allow tAAPL (${TOKEN}) in your vault` },
    ]);
    calls.forEach((c: unknown) => CallSchema.parse(c));

    const early = await h.app.inject({ method: "PATCH", url: `/cards/${card.id}/status`, headers: { cookie }, payload: { status: "armed" } });
    expect(early.statusCode).toBe(409);
    const notYet = await post(`/cards/${card.id}/confirm`, { txIds: [txHash(1)] });
    expect(notYet.statusCode).toBe(409);

    h.chain.allow(vault.address, TOKEN);
    const confirmed = await post(`/cards/${card.id}/confirm`, { txIds: [txHash(1)] });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().card.status).toBe("armed");
    expect((await post(`/cards/${card.id}/confirm`, { txIds: [] })).json().card.status).toBe("armed");

    const charter = (await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter;
    expect(charter.version).toBe(2);
    expect(charter.allowedTokens).toEqual([TOKEN]);

    const habits = (await h.app.inject({ method: "GET", url: `/habits?account=${user.accountId}`, headers: { cookie } })).json();
    expect(habits.habits[0].card).toMatchObject({ id: card.id, status: "armed" });
  });

  it("arms at once when the vault already allows the token, pausing the earlier armed card", async () => {
    const vault = (await makeVault()).json().vault;
    h.chain.allow(vault.address, TOKEN);
    const hash = await shownHash();
    const first = await post("/habits/arm", { token: TOKEN, evidenceHash: hash });
    expect(first.json().card.status).toBe("armed");
    expect(first.json().calls).toEqual([]);
    const second = await post("/habits/arm", { token: TOKEN, evidenceHash: hash });
    expect(second.json().card.status).toBe("armed");
    const cards = (await h.app.inject({ method: "GET", url: "/cards", headers: { cookie } })).json().cards;
    expect(cards.map((c: { id: string; status: string }) => [c.id, c.status])).toEqual([
      [second.json().card.id, "armed"],
      [first.json().card.id, "paused"],
    ]);
  });

  it("refuses a stale habit, a missing one and a banned token", async () => {
    await makeVault();
    expect((await post("/habits/arm", { token: TOKEN, evidenceHash: "0".repeat(64) })).statusCode).toBe(409);
    expect((await post("/habits/arm", { token: tokenAddr(0x999), evidenceHash: "x" })).statusCode).toBe(404);
    expect((await post("/habits/arm", { token: TOKEN, evidenceHash: await shownHash(), edit: { priceChangePct: 0 } })).statusCode).toBe(400);
    const charter = (await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter;
    await h.db.db.update(schema.charters).set({ bannedTokens: [TOKEN] }).where(eq(schema.charters.id, charter.id));
    const banned = await post("/habits/arm", { token: TOKEN, evidenceHash: await shownHash() });
    expect(banned.statusCode).toBe(409);
    expect(banned.json().error).toMatch(/bans/);
  });

  it("rejecting a habit pauses its armed card", async () => {
    const vault = (await makeVault()).json().vault;
    h.chain.allow(vault.address, TOKEN);
    const armed = (await post("/habits/arm", { token: TOKEN, evidenceHash: await shownHash() })).json().card;
    const rejected = await post("/habits/reject", { token: TOKEN });
    expect(rejected.statusCode).toBe(201);
    const [row] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, armed.id));
    expect(row!.status).toBe("paused");
  });
});

describe("charter: prepare, sign in the browser, confirm", () => {
  it("prepares exactly the calls the vault needs, and saves only once the chain matches", async () => {
    const vault = (await makeVault()).json().vault;
    const prepared = await post("/charter/prepare", charterBody);
    expect(prepared.statusCode).toBe(200);
    expect(prepared.json().calls).toEqual([
      { contractId: vault.address, fn: "setLimits", args: ["3000000000000000", "10000000000000000"], gas: 100_000, label: "Set limits: 0.003 ETH per trade, 0.01 ETH per day" },
      { contractId: vault.address, fn: "setTokenAllowed", args: [TOKEN, true], gas: 100_000, label: `Allow tAAPL (${TOKEN}) in your vault` },
    ]);

    const tooEarly = await post("/charter", { ...charterBody, txIds: [txHash(11)] });
    expect(tooEarly.statusCode).toBe(409);
    expect(tooEarly.json().error).toMatch(/Set limits.*Allow tAAPL/);
    expect((await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter.version).toBe(1);

    h.chain.setLimits(vault.address, 3_000_000_000_000_000n, 10_000_000_000_000_000n);
    h.chain.allow(vault.address, TOKEN);
    expect((await post("/charter/prepare", charterBody)).json().calls).toEqual([]);
    const saved = await post("/charter", { ...charterBody, txIds: [txHash(11), txHash(12)] });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().charter).toMatchObject({ version: 2, maxTradeAmount: 0.003, allowedTokens: [TOKEN], ownerAccountId: user.accountId });
    expect((await post("/charter", { ...charterBody, txIds: [] })).json().unchanged).toBe(true);
  });

  it("disallows a token dropped from the charter, and one that is banned", async () => {
    const vault = (await makeVault()).json().vault;
    h.chain.allow(vault.address, TOKEN);
    h.chain.allow(vault.address, OTHER_TOKEN);
    h.chain.setLimits(vault.address, 3_000_000_000_000_000n, 10_000_000_000_000_000n);
    await post("/charter", { ...charterBody, allowedTokens: [TOKEN, OTHER_TOKEN] });
    const calls = (await post("/charter/prepare", { ...charterBody, allowedTokens: [], bannedTokens: [OTHER_TOKEN] })).json().calls;
    expect(calls.map((c: { fn: string; args: unknown[] }) => [c.fn, c.args])).toEqual([
      ["setTokenAllowed", [OTHER_TOKEN, false]],
      ["setTokenAllowed", [TOKEN, false]],
    ]);
  });

  it("validates like before", async () => {
    await makeVault();
    expect((await post("/charter/prepare", { ...charterBody, maxTradeAmount: -1 })).statusCode).toBe(400);
    expect((await post("/charter/prepare", { ...charterBody, maxTradeAmount: 20 })).statusCode).toBe(400);
    expect((await post("/charter/prepare", { ...charterBody, bannedTokens: [TOKEN] })).statusCode).toBe(400);
    const { maxTradeAmount: _drop, ...rest } = charterBody;
    expect((await post("/charter/prepare", { ...rest, maxTradeUsd: 2 })).statusCode).toBe(400);
  });

  it("needs a vault: no on-chain sync, no Charter", async () => {
    expect((await post("/charter/prepare", charterBody)).statusCode).toBe(409);
    expect((await post("/charter", { ...charterBody, txIds: [] })).statusCode).toBe(409);
    expect(await h.db.db.select().from(schema.charters)).toEqual([]);
  });

  it("does not save a Charter when the vault cannot be reached: 503", async () => {
    const vault = (await makeVault()).json().vault;
    h.chain.setLimits(vault.address, 3_000_000_000_000_000n, 10_000_000_000_000_000n);
    h.chain.allow(vault.address, TOKEN);
    h.chain.ops.vaultAllowlist = async () => {
      throw new Error("rpc node down");
    };
    for (const url of ["/charter/prepare", "/charter"]) {
      const res = await post(url, { ...charterBody, txIds: [] });
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatch(/not saved: your vault could not be reached \(rpc node down\)/);
    }
    expect((await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter.version).toBe(1);
  });

  it("disallows a token the vault allows on-chain even when no Charter ever listed it", async () => {
    const vault = (await makeVault()).json().vault;
    h.chain.setLimits(vault.address, 3_000_000_000_000_000n, 10_000_000_000_000_000n);
    h.chain.allow(vault.address, TOKEN);
    h.chain.allow(vault.address, OTHER_TOKEN);
    const calls = (await post("/charter/prepare", charterBody)).json().calls;
    expect(calls.map((c: { fn: string; args: unknown[] }) => [c.fn, c.args])).toEqual([["setTokenAllowed", [OTHER_TOKEN, false]]]);
    expect((await post("/charter", { ...charterBody, txIds: [] })).statusCode).toBe(409);
  });
});

describe("approvals: the owner's wallet sends the call, the api checks it", () => {
  const SELL_UNITS = 20_000_000n;

  async function ask(o: { expiresInMs?: number; side?: "sell"; minOut?: string } = {}) {
    const [card] = await h.db.db
      .insert(schema.cards)
      .values({
        ownerAccountId: user.accountId,
        sourceText: "s",
        conditions: { priceChangePct: -0.5, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 50 },
        action: o.side ? { side: "sell", tokenOut: TOKEN, sellPct: 50 } : { tokenOut: TOKEN, sizeAmount: 0.005 },
      })
      .returning();
    const [intent] = await h.db.db
      .insert(schema.intents)
      .values({ cardId: card!.id, tokenIn: "ETH", tokenOut: TOKEN, ...(o.side ? { side: "sell" as const, tokenAmount: 20, amountIn: 1 } : { amountIn: 0.005 }), expectedSlippageBps: 50, hash: "h", reason: "r" })
      .returning();
    const [approval] = await h.db.db
      .insert(schema.approvals)
      .values({ ownerAccountId: user.accountId, intentId: intent!.id, minAmountOut: o.minOut ?? "99", expiresAt: new Date(Date.now() + (o.expiresInMs ?? 30 * 60_000)) })
      .returning();
    return approval!.id;
  }
  const row = async (id: string) => (await h.db.db.select().from(schema.approvals).where(eq(schema.approvals.id, id)))[0]!;
  const list = async (status = "pending") => (await h.app.inject({ method: "GET", url: `/approvals?status=${status}`, headers: { cookie } })).json().approvals;
  const FIVE_MILLI = 5_000_000_000_000_000n;

  it("lists the open ask with the exact call to send, and an expired one as expired", async () => {
    const vault = await giveVault(h, user);
    const id = await ask();
    const expired = await ask({ expiresInMs: -1000 });
    const [open] = await list();
    expect(open).toMatchObject({ id, status: "pending", intent: { amountIn: 0.005 } });
    expect(open.call).toMatchObject({ contractId: vault.address, fn: "ownerSwap", args: [TOKEN, FIVE_MILLI.toString(), "99"], gas: 500_000 });
    CallSchema.parse(open.call);
    expect((await list()).map((a: { id: string }) => a.id)).toEqual([id]);
    const all = await list("all");
    expect(all.find((a: { id: string }) => a.id === expired)).toMatchObject({ status: "expired", call: null });
    expect((await list("expired")).map((a: { id: string }) => a.id)).toEqual([expired]);
  });

  it("builds an ownerSell call for a sale", async () => {
    await giveVault(h, user);
    await ask({ side: "sell", minOut: "990000000000000000" });
    const [open] = await list();
    expect(open.call).toMatchObject({ fn: "ownerSell", args: [TOKEN, SELL_UNITS.toString(), "990000000000000000"], gas: 500_000 });
  });

  it("approve records the hash and the receipt status once the owner's call succeeded", async () => {
    const vault = await giveVault(h, user);
    const id = await ask();
    const hash = txHash(0x51);
    h.chain.addTransaction(hash, { from: user.accountId, to: vault.address as `0x${string}`, input: ownerCallData("ownerSwap", TOKEN, FIVE_MILLI, 99n) });
    const res = await post(`/approvals/${id}`, { approved: true, txId: hash, note: "ok" });
    expect(res.statusCode).toBe(200);
    expect(res.json().approval).toMatchObject({ status: "approved", txId: hash, txStatus: "success", note: "ok", txUrl: `https://sepolia.basescan.org/tx/${hash}` });
    expect((await post(`/approvals/${id}`, { approved: false })).statusCode).toBe(409);
  });

  it("refuses a transaction that is not exactly this ask, from the owner, to the vault, and successful", async () => {
    const vault = await giveVault(h, user);
    const id = await ask();
    const to = vault.address as `0x${string}`;
    const good = ownerCallData("ownerSwap", TOKEN, FIVE_MILLI, 99n);
    const tryWith = (txId?: string) => post(`/approvals/${id}`, { approved: true, ...(txId ? { txId } : {}) });
    const cases: [string, Parameters<typeof h.chain.addTransaction>[1] | null, RegExp][] = [
      ["unseen", null, /does not show that transaction yet/],
      ["another sender", { from: tokenAddr(0x7), to, input: good }, /not sent from your wallet/],
      ["another contract", { from: user.accountId, to: tokenAddr(0x8), input: good }, /not sent to your vault/],
      ["reverted", { from: user.accountId, to, input: good, status: "reverted" }, /failed on chain/],
      ["not mined", { from: user.accountId, to, input: good, status: null }, /not confirmed yet/],
      ["wrong function", { from: user.accountId, to, input: ownerCallData("ownerSell", TOKEN, FIVE_MILLI, 99n) }, /not ownerSwap/],
      ["other token", { from: user.accountId, to, input: ownerCallData("ownerSwap", OTHER_TOKEN, FIVE_MILLI, 99n) }, /different token/],
      ["other amount", { from: user.accountId, to, input: ownerCallData("ownerSwap", TOKEN, FIVE_MILLI * 2n, 99n) }, /different amount/],
      ["other minimum", { from: user.accountId, to, input: ownerCallData("ownerSwap", TOKEN, FIVE_MILLI, 1n) }, /different minimum/],
      ["not a vault call", { from: user.accountId, to, input: "0x1234" }, /not an ownerSwap or ownerSell/],
    ];
    expect((await tryWith()).statusCode).toBe(400);
    for (const [i, [name, tx, error]] of cases.entries()) {
      const hash = txHash(0x60 + i);
      if (tx) h.chain.addTransaction(hash, tx);
      const res = await tryWith(hash);
      expect([name, res.statusCode]).toEqual([name, 409]);
      expect([name, res.json().error]).toEqual([name, expect.stringMatching(error)]);
    }
    expect((await row(id)).status).toBe("pending");
  });

  it("waits for the node to show a fresh transaction", async () => {
    const vault = await giveVault(h, user);
    const id = await ask();
    const hash = txHash(0x70);
    const real = h.chain.ops.transaction!;
    let reads = 0;
    h.chain.ops.transaction = async (txId) => {
      if (++reads === 3) h.chain.addTransaction(hash, { from: user.accountId, to: vault.address as `0x${string}`, input: ownerCallData("ownerSwap", TOKEN, FIVE_MILLI, 99n) });
      return real(txId);
    };
    expect((await post(`/approvals/${id}`, { approved: true, txId: hash })).statusCode).toBe(200);
    expect(reads).toBe(3);
  });

  it("will not approve an expired ask, and one transaction approves one ask", async () => {
    const vault = await giveVault(h, user);
    const lapsed = await ask({ expiresInMs: -1000 });
    const hash = txHash(0x71);
    h.chain.addTransaction(hash, { from: user.accountId, to: vault.address as `0x${string}`, input: ownerCallData("ownerSwap", TOKEN, FIVE_MILLI, 99n) });
    const late = await post(`/approvals/${lapsed}`, { approved: true, txId: hash });
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatch(/expired/);
    expect((await row(lapsed)).status).toBe("pending");

    const first = await ask();
    expect((await post(`/approvals/${first}`, { approved: true, txId: hash })).statusCode).toBe(200);
    const second = await ask();
    const reused = await post(`/approvals/${second}`, { approved: true, txId: hash });
    expect(reused.statusCode).toBe(409);
    expect(reused.json().error).toMatch(/already approved another/);
  });

  it("reject only writes the database", async () => {
    const id = await ask();
    const res = await post(`/approvals/${id}`, { approved: false, note: "too big" });
    expect(res.json().approval).toMatchObject({ status: "rejected", txId: null, txStatus: null, note: "too big" });
  });

  it("rejects a bad approval ID with 400", async () => {
    expect((await post("/approvals/not-a-uuid", { approved: true })).statusCode).toBe(400);
  });
});

describe("POST /wallet/refresh", () => {
  it("answers ok for a signed-in user", async () => {
    const res = await post("/wallet/refresh", {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});

describe("charter for a vault that has none", () => {
  it("is read from the vault itself, saved once as version 1, and needs nothing signed", async () => {
    const vault = await giveVault(h, user);
    h.chain.allow(vault.address, TOKEN);
    const get = () => h.app.inject({ method: "GET", url: "/charter", headers: { cookie } });
    const first = await get();
    expect(first.statusCode).toBe(200);
    expect(first.json().charter).toMatchObject({ version: 1, maxTradeAmount: 0.002, dailyCapAmount: 0.01, allowedTokens: [TOKEN], bannedTokens: [] });
    expect((await get()).json().charter.version).toBe(1);
    const rows = await h.db.db.select().from(schema.charters).where(eq(schema.charters.ownerAccountId, user.accountId));
    expect(rows).toHaveLength(1);
    // It matches the chain, so editing starts from what the vault enforces.
    expect((await post("/charter/prepare", { ...first.json().charter, statement: "s" })).json().calls).toEqual([]);
  });

  it("stays null with no vault", async () => {
    expect((await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter).toBeNull();
  });
});
