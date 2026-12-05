import { HASHSCAN } from "@alter/chain";
import { ApprovalInputSchema, renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { clearStatusCache } from "./status.js";

const { approvals, cards, intents } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
const QuerySchema = z.object({ status: z.enum(["pending", "approved", "rejected", "all"]).default("pending") });
/** `txId`: the ScheduleSign transaction the browser already sent. */
const AnswerSchema = ApprovalInputSchema.extend({ txId: z.string().min(1).max(100).optional() });
/** The worker fills in the real result from the mirror node once the scheduled swap has run (apps/worker agent.ts). */
const SIGNED_NOT_YET_EXECUTED = "SIGNED_NOT_YET_EXECUTED";

export const approvalRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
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
    const { approved, note, txId } = AnswerSchema.parse(req.body);
    const db = requireDb(deps);

    const mine = and(eq(approvals.id, id), eq(approvals.ownerAccountId, accountId));
    const [found] = await db.select().from(approvals).where(mine);
    if (!found) throw new HttpError(404, "No approval with that ID.");
    if (found.status !== "pending") throw new HttpError(409, `This request was already ${found.status}.`);
    if (approved && !found.scheduleId) throw new HttpError(409, "This ask has no scheduled transaction to sign.");

    const [row] = await db
      .update(approvals)
      .set(
        approved
          ? { status: "approved", note: note ?? null, txId: txId ?? null, txStatus: SIGNED_NOT_YET_EXECUTED, decidedAt: new Date() }
          : { status: "rejected", note: note ?? null, decidedAt: new Date() },
      )
      .where(and(mine, eq(approvals.status, "pending")))
      .returning();
    if (!row) throw new HttpError(409, "This request was already answered.");
    clearStatusCache(accountId);
    return { approval: row };
  });
};
