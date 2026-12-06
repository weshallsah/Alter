import { idToAddress } from "@alter/chain";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Extraction } from "./compile.js";
import { clearHabitCache } from "./routes/habits.js";
import { buySellHistory, giveVault, harness, signIn, testAccount, TOKEN, type Harness, type TestAccount } from "./test/helpers.js";

const alice = testAccount("0.0.8201", "ED25519");
const bob = testAccount("0.0.8202", "ECDSA");
const OTHER_TOKEN = "0.0.2222";

const chatCard = {
  sourceText: "buy SAUCE when it falls 2% within 10 minutes, 1 HBAR",
  conditions: { priceChangePct: -2, windowMin: 10, minMinutesSinceLastTrade: 10, maxExposurePct: 25 },
  action: { tokenOut: TOKEN, sizeAmount: 1 },
};
const extraction: Extraction = {
  isTradingRule: true,
  token: "SAUCE",
  action: "buy",
  direction: "fall",
  percent: 2,
  windowMinutes: 10,
  sizeHbar: 1,
  sellPercent: null,
  sizeInOtherUnit: null,
  cooldownMinutes: null,
  maxExposurePercent: null,
  quotes: { token: "SAUCE", move: "falls 2%", window: "within 10 minutes", size: "1 HBAR", cooldown: null, exposure: null },
};

let h: Harness;
let cookies: Record<string, string>;
let extracted: string[];
beforeEach(async () => {
  clearHabitCache();
  extracted = [];
  h = await harness([alice, bob], {
    extract: async (text) => {
      extracted.push(text);
      // The token is the word after "When", as a model would read it; the rest of the rule is fixed.
      const sym = /^When (\S+) falls/.exec(text)?.[1];
      return sym ? { ...extraction, token: sym, quotes: { ...extraction.quotes, token: sym } } : extraction;
    },
  });
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
});
afterEach(() => h.close());

const post = (who: string, url: string, payload: unknown) =>
  h.app.inject({ method: "POST", url, headers: { cookie: cookies[who]! }, payload: payload as object });
const get = (who: string, url: string) => h.app.inject({ method: "GET", url, headers: { cookie: cookies[who]! } });

async function charter(account: TestAccount, allowedTokens: string[], bannedTokens: string[] = []) {
  await h.db.db.insert(schema.charters).values({
    ownerAccountId: account.accountId,
    version: 1,
    hash: `h-${account.accountId}`,
    statement: "s",
    allowedTokens,
    bannedTokens,
    maxTradeAmount: 2,
    dailyCapAmount: 10,
    maxSlippageBps: 100,
  });
}

describe("chat-taught cards", () => {
  it("compile needs a session and an LLM key, and says so", async () => {
    expect((await h.app.inject({ method: "POST", url: "/cards/compile", payload: { text: "buy SAUCE when it dips" } })).statusCode).toBe(401);
    const bare = await harness([alice]);
    const cookie = await signIn(bare.app, alice);
    const res = await bare.app.inject({ method: "POST", url: "/cards/compile", headers: { cookie }, payload: { text: "buy SAUCE when it dips" } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/LLM_API_KEY/);
    await bare.close();
  });

  it("compile reads token symbols from the listed tokens and the caller's own Charter only, and saves nothing", async () => {
    h.chain.symbols.set(OTHER_TOKEN, "BOBA");
    await charter(alice, [OTHER_TOKEN]);
    const text = "When BOBA falls 2% within 10 minutes, buy 1 HBAR of it";
    const listed = "When USDC falls 2% within 10 minutes, buy 1 HBAR of it";
    const prior = process.env.SAUCE_TOKEN_ID;
    delete process.env.SAUCE_TOKEN_ID;
    try {
      const mine = (await post("alice", "/cards/compile", { text })).json();
      expect(mine).toMatchObject({ status: "ok", card: { action: { tokenOut: OTHER_TOKEN, sizeAmount: 1 } }, tokenSymbol: "BOBA" });
      expect(mine.assumptions).toHaveLength(2);
      const theirs = (await post("bob", "/cards/compile", { text })).json();
      expect(theirs.status).toBe("questions");
      expect(theirs.questions.join(" ")).toMatch(/don't know the token "BOBA"/);
      // A listed token is known to everyone, by its symbol.
      const usdc = (await post("bob", "/cards/compile", { text: listed })).json();
      expect(usdc).toMatchObject({ status: "ok", card: { action: { tokenOut: "0.0.5449" } } });
    } finally {
      if (prior !== undefined) process.env.SAUCE_TOKEN_ID = prior;
    }
    expect(extracted).toEqual([text, text, listed]);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("will not save a card the owner has not confirmed, or one with extra fields", async () => {
    await giveVault(h, alice);
    expect((await post("alice", "/cards", chatCard)).statusCode).toBe(400);
    expect((await post("alice", "/cards", { ...chatCard, confirmed: false })).statusCode).toBe(400);
    expect((await post("alice", "/cards", { ...chatCard, confirmed: true, status: "armed" })).statusCode).toBe(400);
    expect((await post("alice", "/cards", { ...chatCard, confirmed: true, evidenceHash: "x" })).statusCode).toBe(400);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("refuses a token SaucerSwap has no HBAR pool for, before anything is saved", async () => {
    await giveVault(h, alice);
    h.chain.noPool.add(OTHER_TOKEN);
    const res = await post("alice", "/cards", { ...chatCard, action: { tokenOut: OTHER_TOKEN, sizeAmount: 1 }, confirmed: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(`SaucerSwap has no HBAR pool for SAUCE (${OTHER_TOKEN}), so Alter can't trade it.`);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("needs a vault", async () => {
    const res = await post("alice", "/cards", { ...chatCard, confirmed: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/vault/);
  });

  it("waits as pending_allow with setTokenAllowed to sign, then arms on confirm", async () => {
    const vault = await giveVault(h, alice);
    const res = await post("alice", "/cards", { ...chatCard, confirmed: true });
    expect(res.statusCode).toBe(201);
    const { card, calls } = res.json();
    expect(card).toMatchObject({ status: "pending_allow", ownerAccountId: alice.accountId, habit: null, evidence: null });
    expect(calls).toEqual([
      { contractId: vault.contractId, fn: "setTokenAllowed", args: [idToAddress(TOKEN), true], gas: 900_000, label: `Allow SAUCE (${TOKEN}) in your vault` },
    ]);
    h.chain.allow(vault.address, TOKEN);
    const confirmed = await post("alice", `/cards/${card.id}/confirm`, { txIds: ["0.0.8201@1.1"] });
    expect(confirmed.json().card.status).toBe("armed");
  });

  it("arms at once beside the owner's other cards on the same token, and refuses an exact copy", async () => {
    const va = await giveVault(h, alice);
    const vb = await giveVault(h, bob);
    h.chain.allow(va.address, TOKEN);
    h.chain.allow(vb.address, TOKEN);
    const bobCard = (await post("bob", "/cards", { ...chatCard, confirmed: true })).json().card;
    const first = (await post("alice", "/cards", { ...chatCard, confirmed: true })).json();
    expect(first.card.status).toBe("armed");
    expect(first.calls).toEqual([]);
    const deeper = { ...chatCard, conditions: { ...chatCard.conditions, priceChangePct: -5 } };
    const second = (await post("alice", "/cards", { ...deeper, confirmed: true })).json().card;
    const copy = await post("alice", "/cards", { ...chatCard, confirmed: true });
    expect(copy.statusCode).toBe(409);
    expect(copy.json().error).toMatch(/exactly these numbers is already on/);
    const rows = await h.db.db.select().from(schema.cards);
    const status = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    expect(status).toEqual({ [bobCard.id]: "armed", [first.card.id]: "armed", [second.id]: "armed" });
  });

  it("caps an owner's armed cards, and re-arming a paused copy is refused while the original runs", async () => {
    const va = await giveVault(h, alice);
    h.chain.allow(va.address, TOKEN);
    const at = (pct: number) => ({ ...chatCard, conditions: { ...chatCard.conditions, priceChangePct: -pct }, confirmed: true });
    const made = [];
    for (let i = 1; i <= 10; i++) made.push((await post("alice", "/cards", at(i))).json().card);
    expect(made.every((c) => c.status === "armed")).toBe(true);
    const over = await post("alice", "/cards", at(11));
    expect(over.statusCode).toBe(409);
    expect(over.json().error).toMatch(/10 cards on at once/);

    const patch = (id: string, status: string) => h.app.inject({ method: "PATCH", url: `/cards/${id}/status`, headers: { cookie: cookies.alice! }, payload: { status } });
    expect((await patch(made[0].id, "paused")).statusCode).toBe(200);
    expect((await post("alice", "/cards", at(11))).json().card.status).toBe("armed");
    const back = await patch(made[0].id, "armed");
    expect(back.statusCode).toBe(409);
    expect(back.json().error).toMatch(/10 cards on at once/);
    expect((await patch(made[1].id, "paused")).statusCode).toBe(200);
    const copy = (await post("alice", "/cards", at(2))).json().card;
    expect(copy.status).toBe("armed");
    const twin = await patch(made[1].id, "armed");
    expect(twin.statusCode).toBe(409);
    expect(twin.json().error).toMatch(/already on/);
  });

  it.each([
    ["a wait under 5 minutes", { conditions: { ...chatCard.conditions, minMinutesSinceLastTrade: 0 } }, "A card must wait at least 5 minutes between trades."],
    ["a size under 0.5 HBAR", { action: { tokenOut: TOKEN, sizeAmount: 0.1 } }, "A card must spend at least 0.5 HBAR each time it buys."],
    ["an exposure over 50%", { conditions: { ...chatCard.conditions, maxExposurePct: 100 } }, "A card must stop buying by the time the token is 50% of the wallet."],
  ])("refuses %s in plain words and saves nothing", async (_name, patch, error) => {
    await giveVault(h, alice);
    const res = await post("alice", "/cards", { ...chatCard, ...patch, confirmed: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(error);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("refuses a habit armed with a size under the floor", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const hash = (await get("alice", `/habits?account=${alice.accountId}`)).json().habits[0].evidenceHash;
    const tiny = await post("alice", "/habits/arm", { token: TOKEN, evidenceHash: hash, edit: { sizeAmount: 0.01 } });
    expect(tiny.statusCode).toBe(400);
    expect(tiny.json().error).toMatch(/at least 0.5 HBAR/);
    const quick = await post("alice", "/habits/arm", { token: TOKEN, evidenceHash: hash, edit: { minMinutesSinceLastTrade: 1 } });
    expect(quick.json().error).toMatch(/at least 5 minutes/);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("compile turns a rule below the floors into questions in plain words", async () => {
    await charter(alice, [TOKEN]);
    extraction.cooldownMinutes = 1;
    extraction.quotes.cooldown = "1 minute";
    try {
      const res = (await post("alice", "/cards/compile", { text: "When SAUCE falls 2% within 10 minutes, buy 1 HBAR, wait 1 minute" })).json();
      expect(res).toEqual({ status: "questions", questions: ["A card must wait at least 5 minutes between trades."] });
    } finally {
      extraction.cooldownMinutes = null;
      extraction.quotes.cooldown = null;
    }
  });

  it("refuses a token ID with leading zeros, which would slip past the ban and the duplicate-card check", async () => {
    await giveVault(h, alice);
    await charter(alice, [], [TOKEN]);
    const padded = TOKEN.replace("0.0.", "0.0.0");
    const res = await post("alice", "/cards", { ...chatCard, action: { tokenOut: padded, sizeAmount: 1 }, confirmed: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/without leading zeros/);
    const arm = await post("alice", "/habits/arm", { token: padded, evidenceHash: "x" });
    expect(arm.statusCode).toBe(400);
    expect(await h.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("matches stored token IDs that were saved with leading zeros", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const padded = TOKEN.replace("0.0.", "0.0.00");
    const [old] = await h.db.db
      .insert(schema.cards)
      .values({ ownerAccountId: alice.accountId, ...chatCard, action: { tokenOut: padded, sizeAmount: 1 }, status: "armed" })
      .returning();
    // The same card saved with a padded ID is still the same card.
    const copy = await post("alice", "/cards", { ...chatCard, confirmed: true });
    expect(copy.statusCode).toBe(409);
    const [row] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, old!.id));
    expect(row!.status).toBe("armed");

    await charter(bob, [], [padded]);
    await giveVault(h, bob);
    const banned = await post("bob", "/cards", { ...chatCard, confirmed: true });
    expect(banned.statusCode).toBe(409);
    expect(banned.json().error).toMatch(/bans/);
  });

  it("refuses a token the owner's Charter bans", async () => {
    await giveVault(h, alice);
    await charter(alice, [], [TOKEN]);
    const res = await post("alice", "/cards", { ...chatCard, confirmed: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/bans/);
  });
});

describe("card metrics and evidence", () => {
  async function cardWithDecisions(account: TestAccount, verdicts: ("allow" | "ask" | "refuse")[]) {
    const [card] = await h.db.db
      .insert(schema.cards)
      .values({ ownerAccountId: account.accountId, ...chatCard, status: "armed", action: { tokenOut: account === alice ? TOKEN : OTHER_TOKEN, sizeAmount: 1 } })
      .returning();
    for (const [n, verdict] of verdicts.entries()) {
      const [intent] = await h.db.db
        .insert(schema.intents)
        .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 1, expectedSlippageBps: 1, hash: `${card!.id}-${n}`, reason: "r" })
        .returning();
      // An allowed trade that went through carries its receipt status.
      const txStatus = verdict === "allow" ? "SUCCESS" : null;
      await h.db.db.insert(schema.decisions).values({ intentId: intent!.id, verdict, checks: [], charterHash: "h", explanation: "e", txStatus });
    }
    return card!.id;
  }

  it("counts each owner's own decisions only", async () => {
    const a = await cardWithDecisions(alice, ["allow", "ask", "refuse", "refuse"]);
    const b = await cardWithDecisions(bob, ["allow"]);
    const mine = (await get("alice", "/cards")).json().cards;
    expect(mine.map((c: { id: string }) => c.id)).toEqual([a]);
    expect(mine[0].metrics).toMatchObject({ fires: 4, allowed: 1, asked: 1, refused: 2 });
    expect(mine[0]).toMatchObject({ evidence: null, evidenceSource: null });
    const theirs = (await get("bob", "/cards")).json().cards;
    expect(theirs.map((c: { id: string }) => c.id)).toEqual([b]);
    expect(theirs[0].metrics).toMatchObject({ fires: 1, allowed: 1, asked: 0, refused: 0 });
  });

  it("applies settled rows: an UNKNOWN trade takes its later result and the settled row is not a fire", async () => {
    const [card] = await h.db.db
      .insert(schema.cards)
      .values({ ownerAccountId: alice.accountId, ...chatCard, status: "armed", action: { tokenOut: TOKEN, sizeAmount: 1 } })
      .returning();
    const trade = async (n: number, settled: string) => {
      const [intent] = await h.db.db
        .insert(schema.intents)
        .values({ cardId: card!.id, tokenIn: "HBAR", tokenOut: TOKEN, amountIn: 1, expectedSlippageBps: 1, hash: `s-${n}`, reason: "r" })
        .returning();
      const row = { intentId: intent!.id, verdict: "allow" as const, checks: [], charterHash: "h", explanation: "e", txId: `0.0.9@${n}.0` };
      await h.db.db.insert(schema.decisions).values({ ...row, txStatus: "UNKNOWN" });
      await h.db.db.insert(schema.decisions).values({ ...row, event: "settled", txStatus: settled });
    };
    await trade(1, "SUCCESS");
    await trade(2, "CONTRACT_REVERT_EXECUTED");
    const mine = (await get("alice", "/cards")).json().cards;
    expect(mine[0].metrics).toMatchObject({ fires: 2, allowed: 1, refused: 1, asked: 0 });
  });

  it("re-arming a habit swaps its own card; a card the owner wrote for the token keeps running, also after a reject", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const own = (await post("alice", "/cards", { ...chatCard, confirmed: true })).json().card;
    const hash = (await get("alice", `/habits?account=${alice.accountId}`)).json().habits[0].evidenceHash;
    const first = (await post("alice", "/habits/arm", { token: TOKEN, evidenceHash: hash })).json().card;
    const second = (await post("alice", "/habits/arm", { token: TOKEN, evidenceHash: hash, edit: { sizeAmount: 1.5 } })).json().card;
    const statuses = async () => Object.fromEntries((await h.db.db.select().from(schema.cards)).map((r) => [r.id, r.status]));
    expect(await statuses()).toMatchObject({ [own.id]: "armed", [first.id]: "paused", [second.id]: "armed" });

    expect((await post("alice", "/habits/reject", { token: TOKEN })).statusCode).toBe(201);
    expect(await statuses()).toMatchObject({ [own.id]: "armed", [first.id]: "paused", [second.id]: "paused" });
  });

  it("stores the evidence a habit card was armed on, visible to its owner only", async () => {
    const vault = await giveVault(h, alice);
    h.chain.allow(vault.address, TOKEN);
    const hash = (await get("alice", `/habits?account=${alice.accountId}`)).json().habits[0].evidenceHash;
    const armed = (await post("alice", "/habits/arm", { token: TOKEN, evidenceHash: hash, edit: { sizeAmount: 1.5 } })).json().card;
    const [row] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, armed.id));
    expect(row!.evidence).toMatchObject({ supportingTrades: expect.any(Number) });
    expect(row!.evidence!.backtest).not.toBeNull();
    const mine = (await get("alice", "/cards")).json().cards;
    expect(mine[0]).toMatchObject({ id: armed.id, evidenceSource: "recorded", evidence: row!.evidence });
    expect((await get("bob", "/cards")).json().cards).toEqual([]);
  });
});

describe("sell cards", () => {
  const sellCard = {
    sourceText: "sell a quarter of my SAUCE when it rises 3% within an hour",
    conditions: { priceChangePct: 3, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 0 },
    action: { side: "sell", tokenOut: TOKEN, sellPct: 25 },
  };
  let s: Harness;
  let cookie: string;
  beforeEach(async () => {
    clearHabitCache();
    s = await harness([alice], { history: async () => buySellHistory(8) });
    cookie = await signIn(s.app, alice);
  });
  afterEach(() => s.close());
  const send = (method: "GET" | "POST", url: string, payload?: unknown) =>
    s.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload: payload as object } : {}) });

  it("arm on a vault that can sell, beside a buy card on the same token and numbers", async () => {
    const vault = await giveVault(s, alice);
    s.chain.allow(vault.address, TOKEN);
    const sold = await send("POST", "/cards", { ...sellCard, confirmed: true });
    expect(sold.statusCode).toBe(201);
    expect(sold.json().card).toMatchObject({ status: "armed", action: { side: "sell", sellPct: 25 } });
    expect(sold.json().card.sentence).toBe("When SAUCE rises 3% or more within 60 minutes, sell 25% of the SAUCE held, at most once every 30 minutes.");
    const bought = await send("POST", "/cards", { ...sellCard, action: { tokenOut: TOKEN, sizeAmount: 25 }, confirmed: true });
    expect(bought.json().card.status).toBe("armed");
    expect((await send("POST", "/cards", { ...sellCard, confirmed: true })).statusCode).toBe(409);
  });

  it("are refused, before anything is saved, for a vault made before selling existed", async () => {
    const vault = await giveVault(s, alice);
    s.chain.vaults.get(vault.address.toLowerCase())!.version = 1;
    const res = await send("POST", "/cards", { ...sellCard, confirmed: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/made before selling existed/);
    expect(await s.db.db.select().from(schema.cards)).toEqual([]);
  });

  it("refuse a sell action with an HBAR size, or a share over 100%", async () => {
    await giveVault(s, alice);
    expect((await send("POST", "/cards", { ...sellCard, action: { ...sellCard.action, sizeAmount: 1 }, confirmed: true })).statusCode).toBe(400);
    expect((await send("POST", "/cards", { ...sellCard, action: { ...sellCard.action, sellPct: 150 }, confirmed: true })).statusCode).toBe(400);
  });

  it("habits show a buy and a sell habit; each arms and rejects on its own side", async () => {
    const vault = await giveVault(s, alice);
    s.chain.allow(vault.address, TOKEN);
    const habits = (await send("GET", `/habits?account=${alice.accountId}`)).json().habits;
    const buyH = habits.find((h: { habit: { side?: string } }) => h.habit.side === undefined);
    const sellH = habits.find((h: { habit: { side?: string } }) => h.habit.side === "sell");
    expect(buyH).toBeDefined();
    expect(sellH.draft.action).toMatchObject({ side: "sell", tokenOut: TOKEN });
    expect(sellH.sentence).toMatch(/you sold SAUCE after it rose/);

    const buyCard = (await send("POST", "/habits/arm", { token: TOKEN, evidenceHash: buyH.evidenceHash })).json().card;
    const wrongSign = await send("POST", "/habits/arm", { token: TOKEN, side: "sell", evidenceHash: sellH.evidenceHash, edit: { priceChangePct: -1 } });
    expect(wrongSign.statusCode).toBe(400);
    const sellArm = await send("POST", "/habits/arm", { token: TOKEN, side: "sell", evidenceHash: sellH.evidenceHash, edit: { sellPct: 40 } });
    expect(sellArm.statusCode).toBe(201);
    const sellCardRow = sellArm.json().card;
    expect(sellCardRow).toMatchObject({ status: "armed", action: { side: "sell", sellPct: 40 } });

    // Rejecting the sell habit pauses only its card; the buy habit's card keeps running.
    expect((await send("POST", "/habits/reject", { token: TOKEN, side: "sell" })).statusCode).toBe(201);
    const status = Object.fromEntries((await s.db.db.select().from(schema.cards)).map((r) => [r.id, r.status]));
    expect(status[buyCard.id]).toBe("armed");
    expect(status[sellCardRow.id]).toBe("paused");
    const after = (await send("GET", `/habits?account=${alice.accountId}`)).json().habits;
    expect(after.find((h: { habit: { side?: string } }) => h.habit.side === "sell").card.status).toBe("rejected");
    expect(after.find((h: { habit: { side?: string } }) => h.habit.side === undefined).card.status).toBe("armed");
  });
});

describe("deleting a card", () => {
  async function armedCard(account: TestAccount) {
    const [row] = await h.db.db
      .insert(schema.cards)
      .values({ ownerAccountId: account.accountId, ...chatCard, status: "armed" })
      .returning();
    return row!;
  }

  it("takes the card out of the owner's list and stops it, keeping the row", async () => {
    const card = await armedCard(alice);
    const res = await post("alice", `/cards/${card.id}/delete`, {});
    expect(res.statusCode).toBe(200);
    expect(res.json().card.status).toBe("rejected");
    expect((await get("alice", "/cards")).json().cards).toEqual([]);
    const [row] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, card.id));
    expect(row!.status).toBe("rejected");
    // Deleting twice is fine.
    expect((await post("alice", `/cards/${card.id}/delete`, {})).statusCode).toBe(200);
  });

  it("cannot delete someone else's card, or without signing in", async () => {
    const card = await armedCard(alice);
    expect((await post("bob", `/cards/${card.id}/delete`, {})).statusCode).toBe(404);
    expect((await h.app.inject({ method: "POST", url: `/cards/${card.id}/delete`, payload: {} })).statusCode).toBe(401);
    const [row] = await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, card.id));
    expect(row!.status).toBe("armed");
  });
});
