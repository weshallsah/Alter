import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { asc } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordTick, TICK_HISTORY_MS } from "./ticks.js";

let t: TestDatabase;
beforeEach(async () => {
  t = await createTestDatabase();
});
afterEach(() => t.drop());

const rows = () => t.db.select().from(schema.workerTicks).orderBy(asc(schema.workerTicks.id));

async function addDecision(label: string) {
  const [card] = await t.db
    .insert(schema.cards)
    .values({
      ownerAccountId: "0x00000000000000000000000000000000000000d1",
      sourceText: label,
      conditions: { priceChangePct: -1, windowMin: 5, minMinutesSinceLastTrade: 2, maxExposurePct: 50 },
      action: { tokenOut: "0x00000000000000000000000000000000000000a1", sizeAmount: 0.001 },
      status: "paused",
    })
    .returning();
  const [intent] = await t.db
    .insert(schema.intents)
    .values({ cardId: card!.id, tokenIn: "ETH", tokenOut: "0x00000000000000000000000000000000000000a1", amountIn: 1, expectedSlippageBps: 1, hash: label, reason: label })
    .returning();
  await t.db.insert(schema.decisions).values({ intentId: intent!.id, verdict: "allow", checks: [], charterHash: "h", explanation: label });
}

describe("recordTick", () => {
  it("writes one row per tick with vaults read and the decisions the tick made", async () => {
    await addDecision("before the tick");
    const at = new Date("2026-12-05T10:00:00Z");
    await recordTick(
      t.db,
      async () => {
        await addDecision("one");
        await addDecision("two");
        return { vaultsRead: 3 };
      },
      { now: () => at },
    );
    expect(await rows()).toEqual([expect.objectContaining({ at, vaultsRead: 3, decisions: 2, error: null })]);
    expect((await rows())[0]!.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("writes a row when the tick throws, then rethrows", async () => {
    await expect(
      recordTick(t.db, async () => {
        await addDecision("half done");
        throw new Error("rpc request failed: HTTP 503");
      }),
    ).rejects.toThrow(/HTTP 503/);
    expect(await rows()).toEqual([expect.objectContaining({ vaultsRead: 0, decisions: 1, error: "rpc request failed: HTTP 503" })]);
  });

  it("keeps an error reported inside a finished tick", async () => {
    await recordTick(t.db, async () => ({ vaultsRead: 2, error: "card failed" }));
    expect(await rows()).toEqual([expect.objectContaining({ vaultsRead: 2, error: "card failed" })]);
  });

  it("writes no row for a tick skipped because another worker held the lock", async () => {
    await recordTick(t.db, async () => ({ vaultsRead: 0, skipped: true }));
    expect(await rows()).toEqual([]);
  });

  it("prunes rows older than 7 days", async () => {
    const now = new Date("2026-12-05T10:00:00Z");
    await t.db.insert(schema.workerTicks).values([
      { at: new Date(now.getTime() - TICK_HISTORY_MS - 60_000), durationMs: 1, vaultsRead: 0, decisions: 0 },
      { at: new Date(now.getTime() - TICK_HISTORY_MS + 60_000), durationMs: 1, vaultsRead: 0, decisions: 0 },
    ]);
    await recordTick(t.db, async () => {}, { now: () => now });
    const left = await rows();
    expect(left).toHaveLength(2);
    expect(left.map((r) => r.at.getTime())).toEqual([now.getTime() - TICK_HISTORY_MS + 60_000, now.getTime()]);
  });
});
