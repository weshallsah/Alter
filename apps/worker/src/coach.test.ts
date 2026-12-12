import type { PoolState } from "@alter/chain";
import type { Charter, CoachFinding } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coachDue, planCoachRows, refreshCoach } from "./coach.js";
import { GAS_CAP_EXPLANATION, REVOKED_DETAIL } from "./refusal-words.js";

const OWNER = "0x00000000000000000000000000000000000000d1";
const AAPL = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const NOW = new Date("2026-12-12T16:00:00Z");

const finding = (key: string, lastAt: string): CoachFinding => ({ key, check: "slippage", cardId: "c", tokenSymbol: "tAAPL", refusals: 1, lastAt, mistake: "m", fixText: "f", fix: { kind: "none" }, numbers: {} });

describe("planCoachRows", () => {
  it("writes new findings, removes ones no longer found", () => {
    const plan = planCoachRows([{ key: "old", status: "open", updatedAt: NOW }], [finding("new", NOW.toISOString())]);
    expect(plan).toEqual({ upsert: [finding("new", NOW.toISOString())], keep: [], remove: ["old"] });
  });
  it("keeps a dismissed finding dismissed until a newer refusal arrives", () => {
    const row = { key: "k", status: "dismissed" as const, updatedAt: NOW };
    expect(planCoachRows([row], [finding("k", "2026-12-12T15:00:00Z")]).keep).toEqual(["k"]);
    expect(planCoachRows([row], [finding("k", "2026-12-12T17:00:00Z")]).upsert.map((f) => f.key)).toEqual(["k"]);
  });
});

describe("coachDue", () => {
  it("runs on a refusal, otherwise at most every 10 minutes", () => {
    const o = `owner-${Math.random()}`;
    expect(coachDue(o, NOW, false)).toBe(true);
    expect(coachDue(o, new Date(NOW.getTime() + 60_000), false)).toBe(false);
    expect(coachDue(o, new Date(NOW.getTime() + 60_000), true)).toBe(true);
    expect(coachDue(o, new Date(NOW.getTime() + 12 * 60_000), false)).toBe(true);
  });
});

describe("refreshCoach", () => {
  let db: TestDatabase;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.close();
  });

  const charter: Charter = { allowedTokens: [AAPL], bannedTokens: [], maxTradeAmount: 0.1, dailyCapAmount: 0.1, maxSlippageBps: 100, statement: "s", hash: "h", version: 1 };
  const pools = new Map<string, PoolState>([[AAPL, { token: { symbol: "tAAPL" }, reserveEth: 20_700_000_000_000_000n } as unknown as PoolState]]);

  async function refusal(cardId: string, failedCheck: string, explanation: string, checks: { name: string; pass: boolean; detail: string }[] = []) {
    const [intent] = await db.db
      .insert(schema.intents)
      .values({ cardId, tokenIn: "ETH", tokenOut: AAPL, tokenOutSymbol: "tAAPL", amountIn: "0.01", expectedSlippageBps: 3280, hash: `h${Math.random()}`, reason: "r" })
      .returning();
    await db.db.insert(schema.decisions).values({ intentId: intent!.id, verdict: "refuse", failedCheck, checks: checks as never, charterHash: "h", explanation, createdAt: new Date(NOW.getTime() - 60_000) });
  }

  it("stores the slippage finding, skips fee-allowance refusals, names a revoked key", async () => {
    const [card] = await db.db
      .insert(schema.cards)
      .values({ ownerAccountId: OWNER, sourceText: "buy tAAPL", conditions: { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 5, maxExposurePct: 50 }, action: { tokenOut: AAPL, sizeAmount: 0.01 }, status: "armed", updatedAt: new Date(NOW.getTime() - 3_600_000) })
      .returning();
    await refusal(card!.id, "slippage", "Refused. slippage");
    await refusal(card!.id, "daily_cap", GAS_CAP_EXPLANATION);
    await refusal(card!.id, "paused", `Refused. ${REVOKED_DETAIL}`, [{ name: "paused", pass: false, detail: REVOKED_DETAIL }]);

    const open = await refreshCoach(db.db, { ownerId: OWNER, charter, spentTodayEth: 0, agent: { paused: false, revoked: true }, pools, now: NOW });
    expect(open.map((f) => f.key).sort()).toEqual([`${card!.id}:slippage`, "owner:revoked"]);
    expect(open.find((f) => f.check === "slippage")!.fix).toMatchObject({ kind: "resize", toEth: 0.00013 });

    const rows = await db.db.select().from(schema.coachFindings).where(eq(schema.coachFindings.ownerAccountId, OWNER));
    expect(rows).toHaveLength(2);

    // Once the card is resized, the next run clears the finding.
    await db.db.update(schema.cards).set({ action: { tokenOut: AAPL, sizeAmount: 0.00013 }, updatedAt: NOW }).where(eq(schema.cards.id, card!.id));
    const after = await refreshCoach(db.db, { ownerId: OWNER, charter, spentTodayEth: 0, agent: { paused: false, revoked: true }, pools, now: NOW });
    expect(after.map((f) => f.key)).toEqual(["owner:revoked"]);
  });
});
