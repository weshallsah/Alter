import { CallSchema, VaultResponseSchema } from "@alter/core";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { clearHabitCache } from "./routes/habits.js";
import { FAKE_AGENT, FAKE_ROUTER, FAKE_WETH, giveVault, harness, ownerCallData, SECRET, signIn, testAccount, TOKEN, tokenAddr, txHash, type Harness } from "./test/helpers.js";

const user = testAccount("t9101");
const OTHER_TOKEN = tokenAddr(0x2222);
const charterBody = { allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.003, dailyCapAmount: 0.01, maxSlippageBps: 100, statement: "Small trades only." };

let h: Harness;
let cookie: string;
beforeEach(async () => {
  clearHabitCache();
  vi.stubEnv("AGENT_ADDRESS", FAKE_AGENT);
  vi.stubEnv("V2_ROUTER", FAKE_ROUTER);
  vi.stubEnv("WETH", FAKE_WETH);
  h = await harness([user]);
  cookie = await signIn(h.app, user);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await h.close();
});

const post = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: { cookie }, payload: payload as object });
/** The owner's wallet deploys a vault on the fake node (limits 0.002 ETH per trade, 0.01 ETH per day). */
const deploy = (owner: string = user.accountId, agent?: string) =>
  h.chain.deployVault({ owner: owner as `0x${string}`, perTradeLimit: 2_000_000_000_000_000n, dailyCap: 10_000_000_000_000_000n }, agent ? { agent: agent as `0x${string}` } : {});
const register = (d: { address: string; txHash: string }) => post("/vault/register", { vaultAddress: d.address, txHash: d.txHash });
const makeVault = () => register(deploy());
async function shownHash(): Promise<string> {
  return (await h.app.inject({ method: "GET", url: `/habits?account=${user.accountId}`, headers: { cookie } })).json().habits[0].evidenceHash;
}

describe("vault recovery on reconnect", () => {
  const me = () => h.app.inject({ method: "GET", url: "/me", headers: { cookie } });

  it("gives a signed-in owner with no saved vault the one already on chain, bound to Alter's agent", async () => {
    const d = deploy();
    h.chain.ops.findOwnerVault = async () => ({ address: d.address as `0x${string}`, txHash: d.txHash as `0x${string}`, blockNumber: 1n });
    const res = await me();
    expect(res.json().vault.address).toBe(d.address);
    // It is saved: the next call does not need the chain.
    h.chain.ops.findOwnerVault = async () => {
      throw new Error("not needed");
    };
    expect((await me()).json().vault.address).toBe(d.address);
  });

  it("answers with no vault when none is on chain, or when the chain cannot be read", async () => {
    expect((await me()).json().vault).toBeNull();
    h.chain.ops.findOwnerVault = async () => {
      throw new Error("rpc down");
    };
    expect((await me()).statusCode).toBe(200);
  });
});

describe("vault registration", () => {
  it("serves the public deploy config: agent, router, weth, default limits in wei, chain id, and no key", async () => {
    vi.stubEnv("AGENT_KEY", "agent-secret-key");
    const res = await h.app.inject({ method: "GET", url: "/vault/deploy-config" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      chainId: 84532,
      agent: FAKE_AGENT,
      router: FAKE_ROUTER,
      weth: FAKE_WETH,
      perTradeLimit: "200000000000000",
      dailyCap: "2000000000000000",
    });
    expect(res.body).not.toContain("agent-secret-key");
  });

  it("answers 503 for the deploy config when an address is not configured", async () => {
    vi.stubEnv("V2_ROUTER", "");
    const res = await h.app.inject({ method: "GET", url: "/vault/deploy-config" });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/V2_ROUTER/);
  });

  it("no longer has a route that deploys for the user", async () => {
    expect((await post("/vault", { perTradeLimit: 0.002, dailyCap: 0.01 })).statusCode).toBe(404);
  });
});

describe("POST /vault/register", () => {
  it("verifies the owner's deploy on chain, stores the vault, its block and a first charter from the vault's limits", async () => {
    const d = deploy();
    const res = await register(d);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    VaultResponseSchema.parse(body);
    expect(body.vault).toMatchObject({ address: d.address, ownerAccountId: user.accountId, ownerEvm: user.accountId, deployTx: d.txHash });
    const [row] = await h.db.db.select().from(schema.vaults).where(eq(schema.vaults.ownerAccountId, user.accountId));
    expect(row!.deployBlock).toBe(1n);
    const charter = (await h.app.inject({ method: "GET", url: "/charter", headers: { cookie } })).json().charter;
    expect(charter).toMatchObject({ version: 1, maxTradeAmount: 0.002, dailyCapAmount: 0.01 });
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).json().vault.address).toBe(d.address);
  });

  it("is idempotent: the same vault again returns it with 200 and saves nothing new", async () => {
    const d = deploy();
    expect((await register(d)).statusCode).toBe(201);
    const again = await register(d);
    expect(again.statusCode).toBe(200);
    expect(again.json().vault.address).toBe(d.address);
    expect(await h.db.db.select().from(schema.vaults)).toHaveLength(1);
    // Even once the node can no longer show the transaction, the stored vault answers.
    expect((await register({ ...d, address: d.address.toUpperCase().replace("0X", "0x") as typeof d.address })).statusCode).toBe(200);
  });

  it("refuses a second, different vault for the same owner", async () => {
    await register(deploy());
    const res = await register(deploy());
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/already have a vault/);
  });

  it("refuses a vault owned by someone else, and a replayed transaction of another owner", async () => {
    const other = testAccount("t9102");
    const d = deploy(other.accountId);
    const res = await register(d);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/different wallet/);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("refuses a vault whose agent is not Alter's agent", async () => {
    const res = await register(deploy(user.accountId, tokenAddr(0xbad)));
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/agent/);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("refuses a deploy transaction that reverted", async () => {
    h.chain.failNextDeploy("reverted");
    const res = await register(deploy());
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/reverted/);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("refuses a transaction that created a different contract than the address given", async () => {
    const d = deploy();
    const other = deploy(tokenAddr(0x77));
    const res = await register({ ...d, address: other.address });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/different contract/);
  });

  it("answers 409 for a transaction the node does not know yet", async () => {
    const res = await register({ ...deploy(), txHash: txHash(0xdead) as `0x${string}` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/not mined/);
  });

  it("refuses when the node is on another chain, and saves nothing", async () => {
    h.chain.setChainId(1);
    const res = await register(deploy());
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/Base Sepolia/);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("refuses to start, and to answer, when BASE_CHAIN_ID is not 84532", async () => {
    vi.stubEnv("BASE_CHAIN_ID", "8453");
    expect(() => buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, secureCookies: false, chain: h.chain.ops, proxySecret: "" })).toThrow(/84532/);
    expect((await h.app.inject({ method: "GET", url: "/vault/deploy-config" })).statusCode).toBe(503);
    expect((await register(deploy())).statusCode).toBe(503);
  });

  it("validates the body", async () => {
    expect((await post("/vault/register", { vaultAddress: "0x1", txHash: "0x2" })).statusCode).toBe(400);
    expect((await post("/vault/register", {})).statusCode).toBe(400);
  });

  it("answers 502 and saves nothing when the node cannot be read", async () => {
    h.chain.ops.verifyVault = async () => {
      throw new Error("rpc down");
    };
    const error = vi.spyOn(h.app.log, "error").mockImplementation(() => {});
    const res = await register(deploy());
    error.mockRestore();
    expect(res.statusCode).toBe(502);
    expect(await h.db.db.select().from(schema.vaults)).toEqual([]);
  });

  it("is safe when two clicks race: one vault, both answered", async () => {
    const d = deploy();
    const [a, b] = await Promise.all([register(d), register(d)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201].sort());
    expect(await h.db.db.select().from(schema.vaults)).toHaveLength(1);
  });

  it("logs a verified vault before saving it, and reports its address when the save fails", async () => {
    const lines: string[] = [];
    const info = vi.spyOn(h.app.log, "info").mockImplementation((...args: unknown[]) => void lines.push(JSON.stringify(args, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
    const error = vi.spyOn(h.app.log, "error").mockImplementation(() => {});
    // Another row already holds this owner's EVM address, so the insert fails.
    const d = deploy();
    await h.db.db.insert(schema.vaults).values({ ownerAccountId: tokenAddr(0x1), ownerEvm: user.accountId, contractId: d.address, address: d.address, deployTx: "0x3" });
    const res = await register(d);
    info.mockRestore();
    error.mockRestore();
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toContain(d.address);
    expect(lines.some((l) => l.includes(d.address) && l.includes("vault registered"))).toBe(true);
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
      ["another sender", { from: tokenAddr(0x7) as `0x${string}`, to, input: good }, /not sent from your wallet/],
      ["another contract", { from: user.accountId, to: tokenAddr(0x8) as `0x${string}`, input: good }, /not sent to your vault/],
      ["reverted", { from: user.accountId, to, input: good, status: "reverted" }, /failed on chain/],
      ["not mined", { from: user.accountId, to, input: good, status: null }, /not confirmed yet/],
      ["wrong function", { from: user.accountId, to, input: ownerCallData("ownerSell", TOKEN, FIVE_MILLI, 99n) }, /not ownerSwap/],
      ["other token", { from: user.accountId, to, input: ownerCallData("ownerSwap", OTHER_TOKEN, FIVE_MILLI, 99n) }, /different stock/],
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
