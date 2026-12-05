import { HASHSCAN, type ScheduleSignProblem } from "@alter/chain";
import { ApprovalInputSchema, renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { clearStatusCache } from "./status.js";

const { approvals, cards, intents } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
const QuerySchema = z.object({ status: z.enum(["pending", "approved", "rejected", "all"]).default("pending") });
/** Signed and checked on the mirror node; the worker fills in the real result once the scheduled swap has run (apps/worker agent.ts). */
const SIGNED_NOT_YET_EXECUTED = "SIGNED_NOT_YET_EXECUTED";
/** Mirror reads while the node catches up with a signature the browser just sent. */
const SIGN_CHECKS = 6;
const SIGN_CHECK_GAP_MS = 1500;

const PROBLEM_WORDS: Record<ScheduleSignProblem, string> = {
  bad_id: "That is not a Hedera transaction ID.",
  not_found: "Hedera does not show that signature yet. If you signed, Alter records it once the trade runs.",
  not_schedule_sign: "That transaction is not a signature of a scheduled transaction.",
  wrong_schedule: "That signature is for a different scheduled transaction.",
  wrong_payer: "That signature was not sent from your account.",
  failed: "Hedera did not accept that signature.",
};

export const approvalRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  /** What is wrong with the claimed ScheduleSign, read from the mirror node; waits a little for it to show up. */
  async function signProblem(txId: string, scheduleId: string, owner: string): Promise<ScheduleSignProblem | null> {
    let problem: ScheduleSignProblem | null = "not_found";
    for (let i = 0; i < SIGN_CHECKS && problem === "not_found"; i++) {
      if (i > 0) await sleep(SIGN_CHECK_GAP_MS);
      try {
        problem = await chain.scheduleSignProblem(txId, scheduleId, owner);
      } catch (err) {
        app.log.warn(err);
        if (i === SIGN_CHECKS - 1) throw new HttpError(502, "Could not read your signature from the Hedera mirror node. Try again.");
      }
    }
    return problem;
  }

  /** Above-limit trades the agent is asking this user about. */
  app.get("/approvals", async (req) => {
    const accountId = requireAccount(deps, req);
    const { status } = QuerySchema.parse(req.query);
    const mine = eq(approvals.ownerAccountId, accountId);
    const rows = await requireDb(deps)
      .select({ approval: approvals, intent: intents, card: cards })
      .from(approvals)
      .innerJoin(intents, eq(approvals.intentId, intents.id))
      .innerJoin(cards, eq(intents.cardId, cards.id))
      .where(status === "all" ? mine : and(mine, eq(approvals.status, status)))
      .orderBy(desc(approvals.createdAt))
      .limit(50);
    return {
      approvals: rows.map(({ approval, intent, card }) => ({
        ...approval,
        scheduleUrl: approval.scheduleId ? `${HASHSCAN}/schedule/${approval.scheduleId}` : null,
        intent: {
          id: intent.id,
          tokenOut: intent.tokenOut,
          tokenOutSymbol: intent.tokenOutSymbol,
          amountIn: intent.amountIn,
          reason: intent.reason,
        },
        card: { id: card.id, sentence: renderCard(card, intent.tokenOutSymbol ?? undefined) },
      })),
    };
  });

  /**
   * Record the user's answer to an ask. Approve: the browser has already signed the
   * agent's ScheduleSign; the worker reads the outcome from the mirror node. Reject:
   * nothing is traded and the worker deletes the schedule. Either way the worker logs it to HCS.
   */
  app.post("/approvals/:id", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = ParamsSchema.parse(req.params);
    const { approved, note, txId } = ApprovalInputSchema.parse(req.body);
    const db = requireDb(deps);

    const mine = and(eq(approvals.id, id), eq(approvals.ownerAccountId, accountId));
    const [found] = await db.select().from(approvals).where(mine);
    if (!found) throw new HttpError(404, "No approval with that ID.");
    if (found.status !== "pending") throw new HttpError(409, `This request was already ${found.status}.`);
    if (approved && !found.scheduleId) throw new HttpError(409, "This ask has no scheduled transaction to sign.");
    if (approved) {
      if (!txId) throw new HttpError(400, "Send the ID of the ScheduleSign transaction your wallet sent.");
      // Approval is recorded only for a signature the mirror node shows: the owner's successful ScheduleSign of this schedule.
      const problem = await signProblem(txId, found.scheduleId!, accountId);
      if (problem) throw new HttpError(409, PROBLEM_WORDS[problem]);
    }

    const [row] = await db
      .update(approvals)
      .set(
        approved
          ? { status: "approved", note: note ?? null, txId: txId!, txStatus: SIGNED_NOT_YET_EXECUTED, decidedAt: new Date() }
          : { status: "rejected", note: note ?? null, decidedAt: new Date() },
      )
      .where(and(mine, eq(approvals.status, "pending")))
      .returning();
    if (!row) throw new HttpError(409, "This request was already answered.");
    clearStatusCache(accountId);
    return { approval: row };
  });
};
