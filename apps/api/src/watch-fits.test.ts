import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { giveVault, harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

// Acceptance tests, docs/watch/contract.md §12 (api watch, `fits` when the per-trade limit binds), green at stage 8.
// The fake chain's token: tAAPL, 6 decimals, 0.05 ETH each (1 ETH buys 20).
// allowedEth = min(perTradeLimit, dailyCap − spentToday) (contract §6 prepareTrade).

const alice = testAccount("t9611");
const HOUR = 3_600_000;
const ws = schema as unknown as Record<string, any>;

let h: Harness;
let cookie: string;
let vault: string;
beforeEach(async () => {
  h = await harness([alice]);
  cookie = await signIn(h.app, alice);
  const v = await giveVault(h, alice);
  h.chain.allow(v.address, TOKEN);
  vault = v.address.toLowerCase();
  await h.db.db.insert(schema.charters).values({ ownerAccountId: alice.accountId, version: 1, hash: "h-alice", statement: "test", allowedTokens: [TOKEN], bannedTokens: [], maxTradeAmount: 0.002, dailyCapAmount: 0.01, maxSlippageBps: 100 });
  await h.db.db.insert(schema.workerStatus).values({ id: 1, lastTickAt: new Date(), detail: { configured: true } }).onConflictDoUpdate({ target: schema.workerStatus.id, set: { lastTickAt: new Date() } });
  // 0.0001 ETH a trade, 0.01 a day: the per-trade limit binds, not today's cap.
  h.chain.setLimits(vault, 100_000_000_000_000n, 10_000_000_000_000_000n);
});
afterEach(() => h.close());

const answer = (id: string, body: object) =>
  h.app.inject({ method: "POST", url: `/watch/alerts/${id}/answer`, headers: { cookie }, payload: body });

async function alertFor(o: Record<string, unknown> = {}) {
  if (!ws.watchAlerts) throw new Error("not implemented: schema.watchAlerts (contract §3, stage 6; routes stage 8)");
  const [row] = await h.db.db
    .insert(ws.watchAlerts)
    .values({
      ownerAccountId: alice.accountId,
      tokenId: TOKEN,
      tokenSymbol: "tAAPL",
      ticker: "AAPL",
      direction: "fall",
      confidence: "low",
      trigger: "news",
      move: { side: "sell", pct: 25 },
      text: "tAAPL is likely to fall (low confidence). 2 sources report bad news in the last 2 h. I'd sell 25% now. What about you?",
      evidence: { pattern: { reason: "flat", currentMovePct: 0.2, similar: 0, fell: 0, rose: 0, baseFell: 0.2, baseRose: 0.2, lowerBound: null, since: "2026-09-18" }, storyIds: [], headlines: [], recordedPubAt: {}, newsUnread: null },
      trace: { suppressedBy: null },
      expiresAt: new Date(Date.now() + HOUR),
      origin: "live",
      ...o,
    })
    .returning();
  return row as { id: string; [k: string]: any };
}
const alertRow = async (id: string) => (await h.db.db.select().from(ws.watchAlerts).where(eq(ws.watchAlerts.id, id)))[0] as any;

describe("fits when the per-trade limit binds (allowedEth = min(perTradeLimit, dailyCap − spentToday))", () => {
  it("a sell of 0.001 ETH with a 0.0001 ETH per-trade limit → the per-trade reason and the size that fits (5%)", async () => {
    h.chain.vaults.get(vault)!.tokens.set(TOKEN, 40_000n); // 0.04 tAAPL = 0.002 ETH; 50% = 0.001 ETH
    const a = await alertFor();
    const res = await answer(a.id, { kind: "text", text: "sell 50%" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      refusal: {
        side: "sell",
        reason: "0.001 ETH is over the agent's per-trade limit of 0.0001 ETH, so Alter can't make this trade for you.",
        fits: { amount: "0.002", pct: 5, ethMoved: 0.0001 },
      },
    });
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: null });
  });

  it("a buy of 0.001 ETH with a 0.0001 ETH per-trade limit → fits.amount is the per-trade limit, not what is left of today's cap", async () => {
    const a = await alertFor({ direction: "rise", move: { side: "buy", eth: 0.001 } });
    const res = await answer(a.id, { kind: "text", text: "buy 0.001 eth" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      refusal: {
        side: "buy",
        reason: "0.001 ETH is over the agent's per-trade limit of 0.0001 ETH, so Alter can't make this trade for you.",
        fits: { amount: "0.0001", ethMoved: 0.0001 },
      },
    });
    expect(await alertRow(a.id)).toMatchObject({ status: "pending", prepared: null });
  });
});
