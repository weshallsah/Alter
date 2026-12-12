// The worker's coach step (docs/coach/contract.md §4): reads an owner's recent refusals, runs core's diagnose(),
// and keeps the coach_findings rows in step. Nothing here trades or edits a card.
import { diagnose, safeTokenSymbol, type Charter, type CoachCard, type CoachFinding, type CoachInput } from "@alter/core";
import type { PoolState } from "@alter/chain";
import { schema, type Db } from "@alter/db";
import { and, desc, eq, gte, inArray, isNotNull, lt, or } from "drizzle-orm";
import { GAS_CAP_EXPLANATION, REVOKED_DETAIL } from "./refusal-words.js";

const { cards, coachFindings, decisions, intents } = schema;

const DAY_MS = 86_400_000;
/** How far back refusals count. */
export const COACH_LOOKBACK_MS = 7 * DAY_MS;
/** An owner with no new refusal is looked at again after this long. */
export const COACH_EVERY_MS = 10 * 60_000;

export interface CoachCtx {
  ownerId: string;
  charter: Charter;
  spentTodayEth: number;
  /** The vault as read this tick. */
  agent: { paused: boolean; revoked: boolean };
  /** Pools already read this tick, by token id. */
  pools: Map<string, PoolState>;
  now: Date;
}

export const startOfUtcDay = (now: Date) => new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
const weiToEth = (wei: bigint) => Number(wei) / 1e18;

/** The rows to write, from the rows there are and what diagnose found. Pure, so it is tested without a database. */
export function planCoachRows(
  existing: { key: string; status: "open" | "dismissed" | "applied"; updatedAt: Date }[],
  findings: CoachFinding[],
): { upsert: CoachFinding[]; keep: string[]; remove: string[] } {
  const byKey = new Map(existing.map((r) => [r.key, r]));
  const found = new Set(findings.map((f) => f.key));
  const upsert: CoachFinding[] = [];
  const keep: string[] = [];
  for (const f of findings) {
    const row = byKey.get(f.key);
    // Dismissed or applied stays so until a refusal newer than that answer comes in.
    if (row && row.status !== "open" && new Date(f.lastAt) <= row.updatedAt) keep.push(f.key);
    else upsert.push(f);
  }
  const remove = existing.filter((r) => !found.has(r.key)).map((r) => r.key);
  return { upsert, keep, remove };
}

/** Builds the coach's input from the database and this tick's pools. */
export async function readCoachInput(db: Db, ctx: CoachCtx): Promise<CoachInput> {
  const ownCards = await db
    .select()
    .from(cards)
    .where(and(eq(cards.ownerAccountId, ctx.ownerId), inArray(cards.status, ["armed", "paused"])));
  const rows = ownCards.length
    ? await db
        .select({
          cardId: intents.cardId,
          check: decisions.failedCheck,
          checks: decisions.checks,
          explanation: decisions.explanation,
          at: decisions.createdAt,
          amountIn: intents.amountIn,
          slippageBps: intents.expectedSlippageBps,
          symbol: intents.tokenOutSymbol,
        })
        .from(decisions)
        .innerJoin(intents, eq(intents.id, decisions.intentId))
        .where(
          and(
            inArray(intents.cardId, ownCards.map((c) => c.id)),
            eq(decisions.event, "evaluated"),
            eq(decisions.verdict, "refuse"),
            isNotNull(decisions.failedCheck),
            gte(decisions.createdAt, new Date(ctx.now.getTime() - COACH_LOOKBACK_MS)),
          ),
        )
        .orderBy(desc(decisions.createdAt))
    : [];

  const symbolOf = new Map<string, string>();
  for (const r of rows) if (r.symbol && !symbolOf.has(r.cardId)) symbolOf.set(r.cardId, r.symbol);

  const refusals: CoachInput["refusals"] = [];
  for (const r of rows) {
    if (r.explanation === GAS_CAP_EXPLANATION) continue; // the fee allowance, not the owner's doing
    const revoked = r.check === "paused" && r.checks.some((c) => c.name === "paused" && c.detail === REVOKED_DETAIL);
    refusals.push({ cardId: r.cardId, check: revoked ? "revoked" : r.check!, at: r.at.toISOString(), amountEth: Number(r.amountIn), slippageBps: r.slippageBps });
  }

  const coachCards: CoachCard[] = ownCards.map((c) => {
    const tokenId = c.action.tokenOut;
    const pool = ctx.pools.get(tokenId);
    const sell = c.action.side === "sell";
    return {
      id: c.id,
      status: c.status as "armed" | "paused",
      tokenId,
      tokenSymbol: pool ? safeTokenSymbol(pool.token.symbol, tokenId) : (symbolOf.get(c.id) ?? tokenId),
      side: sell ? "sell" : "buy",
      sizeEth: sell ? null : ((c.action as { sizeAmount?: number }).sizeAmount ?? null),
      updatedAt: c.updatedAt.toISOString(),
    };
  });

  const poolEth: Record<string, number> = {};
  for (const [id, p] of ctx.pools) poolEth[id.toLowerCase()] = weiToEth(p.reserveEth);

  return {
    refusals,
    cards: coachCards,
    charter: {
      maxSlippageBps: ctx.charter.maxSlippageBps,
      dailyCapEth: ctx.charter.dailyCapAmount,
      bannedTokens: ctx.charter.bannedTokens.map((t) => t.toLowerCase()),
      allowedTokens: ctx.charter.allowedTokens.map((t) => t.toLowerCase()),
    },
    poolEth,
    spentTodayEth: ctx.spentTodayEth,
    dayStart: startOfUtcDay(ctx.now).toISOString(),
    agent: ctx.agent,
  };
}

/** Diagnose one owner and store the result. Returns the open findings. */
export async function refreshCoach(db: Db, ctx: CoachCtx): Promise<CoachFinding[]> {
  const findings = diagnose(await readCoachInput(db, ctx));
  const existing = await db
    .select({ key: coachFindings.key, status: coachFindings.status, updatedAt: coachFindings.updatedAt })
    .from(coachFindings)
    .where(eq(coachFindings.ownerAccountId, ctx.ownerId));
  const plan = planCoachRows(existing, findings);
  await db.transaction(async (tx) => {
    if (plan.remove.length) {
      await tx.delete(coachFindings).where(and(eq(coachFindings.ownerAccountId, ctx.ownerId), inArray(coachFindings.key, plan.remove)));
    }
    for (const f of plan.upsert) {
      await tx
        .insert(coachFindings)
        .values({ ownerAccountId: ctx.ownerId, key: f.key, finding: f, status: "open", updatedAt: ctx.now })
        .onConflictDoUpdate({
          target: [coachFindings.ownerAccountId, coachFindings.key],
          set: { finding: f, status: "open", updatedAt: ctx.now },
          // Checked again in the write itself: a Dismiss or Apply that landed after the read above is kept,
          // unless a refusal newer than that answer came in.
          setWhere: or(eq(coachFindings.status, "open"), lt(coachFindings.updatedAt, new Date(f.lastAt))),
        });
    }
  });
  const kept = new Set(plan.keep);
  return findings.filter((f) => !kept.has(f.key));
}

/** When each owner was last coached, so an owner is looked at after a refusal or every COACH_EVERY_MS. */
const lastRun = new Map<string, number>();
export function coachDue(ownerId: string, now: Date, refusedThisTick: boolean): boolean {
  const last = lastRun.get(ownerId);
  if (!refusedThisTick && last !== undefined && now.getTime() - last < COACH_EVERY_MS) return false;
  lastRun.set(ownerId, now.getTime());
  return true;
}
