import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, signIn, testAccount, TOKEN, type Harness } from "./test/helpers.js";

const alice = testAccount("t8501");
const bob = testAccount("t8502");

let h: Harness;
let cookies: Record<string, string>;
beforeEach(async () => {
  h = await harness([alice, bob]);
  cookies = { alice: await signIn(h.app, alice), bob: await signIn(h.app, bob) };
});
afterEach(() => h.close());

const edit = (who: string, id: string, body: Record<string, unknown>) => h.app.inject({ method: "POST", url: `/cards/${id}/edit`, headers: { cookie: cookies[who]! }, payload: body });
const conditions = { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 5, maxExposurePct: 50 };

async function card(owner: string, o: { sizeAmount?: number; priceChangePct?: number; status?: "armed" | "paused" | "rejected"; sell?: boolean; sourceText?: string } = {}) {
  const action = o.sell ? { side: "sell" as const, tokenOut: TOKEN, sellPct: 25 } : { tokenOut: TOKEN, sizeAmount: o.sizeAmount ?? 0.01 };
  const [row] = await h.db.db
    .insert(schema.cards)
    .values({
      ownerAccountId: owner,
      sourceText: o.sourceText ?? "Made by you: old words",
      conditions: { ...conditions, priceChangePct: o.priceChangePct ?? (o.sell ? 1 : -0.5) },
      action,
      status: o.status ?? "armed",
      updatedAt: new Date(Date.now() - 3_600_000),
    })
    .returning();
  return row!;
}
const read = async (id: string) => (await h.db.db.select().from(schema.cards).where(eq(schema.cards.id, id)))[0]!;

describe("POST /cards/:id/edit", () => {
  it("changes a buy card's dip, size and wait, keeps its prefix and status, writes the sentence again", async () => {
    const c = await card(alice.accountId, { sourceText: "Learned from your trades: old words" });
    const res = await edit("alice", c.id, { priceChangePct: -2, sizeAmount: 0.002, minMinutesSinceLastTrade: 30 });
    expect(res.statusCode).toBe(200);
    const after = await read(c.id);
    expect(after.conditions).toMatchObject({ priceChangePct: -2, minMinutesSinceLastTrade: 30, windowMin: 1, maxExposurePct: 50 });
    expect(after.action).toMatchObject({ sizeAmount: 0.002 });
    expect(after.status).toBe("armed");
    expect(after.sourceText.startsWith("Learned from your trades: ")).toBe(true);
    expect(after.sourceText).toContain("0.002 ETH");
    // The agent's back-off for refusals of the old numbers starts over.
    expect(after.updatedAt.getTime()).toBeGreaterThan(c.updatedAt.getTime());
    expect(res.json().card.sentence).toContain("2%");
  });

  it("a buy always fires on a drop and a sale on a rise, whatever sign is sent", async () => {
    const buy = await card(alice.accountId);
    await edit("alice", buy.id, { priceChangePct: 3, sizeAmount: 0.01, minMinutesSinceLastTrade: 5 });
    expect((await read(buy.id)).conditions.priceChangePct).toBe(-3);
    const sell = await card(alice.accountId, { sell: true });
    await edit("alice", sell.id, { priceChangePct: -4, sizeAmount: 50, minMinutesSinceLastTrade: 5 });
    const s = await read(sell.id);
    expect(s.conditions.priceChangePct).toBe(4);
    expect(s.action).toMatchObject({ side: "sell", sellPct: 50 });
  });

  it("refuses numbers under the card floors, in plain words, and changes nothing", async () => {
    const c = await card(alice.accountId);
    const res = await edit("alice", c.id, { priceChangePct: -1, sizeAmount: 0.00001, minMinutesSinceLastTrade: 5 });
    expect(res.statusCode).toBe(400);
    expect((await read(c.id)).action).toMatchObject({ sizeAmount: 0.01 });
  });

  it("refuses to turn an armed card into a copy of another armed one", async () => {
    await card(alice.accountId, { sizeAmount: 0.002 });
    const c = await card(alice.accountId, { sizeAmount: 0.01 });
    expect((await edit("alice", c.id, { priceChangePct: -0.5, sizeAmount: 0.002, minMinutesSinceLastTrade: 5 })).statusCode).toBe(409);
  });

  it("edits a paused card and leaves it paused; a deleted card cannot be edited", async () => {
    const paused = await card(alice.accountId, { status: "paused" });
    expect((await edit("alice", paused.id, { priceChangePct: -1, sizeAmount: 0.003, minMinutesSinceLastTrade: 10 })).statusCode).toBe(200);
    expect((await read(paused.id)).status).toBe("paused");
    const gone = await card(alice.accountId, { status: "rejected" });
    expect((await edit("alice", gone.id, { priceChangePct: -1, sizeAmount: 0.003, minMinutesSinceLastTrade: 10 })).statusCode).toBe(409);
  });

  it("another owner's card: 404, unchanged", async () => {
    const c = await card(bob.accountId);
    expect((await edit("alice", c.id, { priceChangePct: -1, sizeAmount: 0.003, minMinutesSinceLastTrade: 10 })).statusCode).toBe(404);
    expect((await read(c.id)).action).toMatchObject({ sizeAmount: 0.01 });
  });
});
