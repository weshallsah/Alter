import { hashscanSchedule } from "@alter/chain";
import { ApprovalInputSchema, renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireDb, requireOwner, type AppDeps } from "../deps.js";
import { clearStatusCache } from "./status.js";

const { approvals, cards, intents } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
const QuerySchema = z.object({ status: z.enum(["pending", "approved", "rejected", "all"]).default("pending") });

export const approvalRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  /** Above-limit trades the agent is asking the owner about. */
  app.get("/approvals", async (req) => {
    const { status } = QuerySchema.parse(req.query);
    const query = requireDb(deps)
      .select({ approval: approvals, intent: intents, card: cards })
      .from(approvals)
      .innerJoin(intents, eq(approvals.intentId, intents.id))
      .innerJoin(cards, eq(intents.cardId, cards.id));
    const rows = await (status === "all" ? query : query.where(eq(approvals.status, status)))
      .orderBy(desc(approvals.createdAt))
      .limit(50);
    return {
      approvals: rows.map(({ approval, intent, card }) => ({
        ...approval,
        scheduleUrl: approval.scheduleId ? hashscanSchedule(approval.scheduleId) : null,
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
   * The owner's answer to an ask.
   * Approve: the owner signs the agent's scheduled ownerSwap (or, if there is
   * no schedule, the backend sends ownerSwap directly). Reject: nothing is traded.
   * The worker then writes the answer to HCS and to the decision log.
   */
  app.post("/approvals/:id", async (req) => {
    const { id } = ParamsSchema.parse(req.params);
    const { approved, note } = ApprovalInputSchema.parse(req.body);
    const db = requireDb(deps);

    const [found] = await db
      .select({ approval: approvals, intent: intents })
      .from(approvals)
      .innerJoin(intents, eq(approvals.intentId, intents.id))
      .where(eq(approvals.id, id));
    if (!found) throw new HttpError(404, "No approval with that ID.");
    if (found.approval.status !== "pending") {
      throw new HttpError(409, `This request was already ${found.approval.status}.`);
    }

    if (!approved) {
      const [row] = await db
        .update(approvals)
        .set({ status: "rejected", note: note ?? null, decidedAt: new Date() })
        .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
        .returning();
      if (!row) throw new HttpError(409, "This request was already answered.");
      return { approval: row, execution: null };
    }

    const owner = requireOwner(deps);
    // Sign first, record after. `txStatus` stays null until the signing has
    // finished, and the worker does not log an approval whose txStatus is null.
    const [claimed] = await db
      .update(approvals)
      .set({ status: "approved", note: note ?? null })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
      .returning();
    if (!claimed) throw new HttpError(409, "This request was already answered.");

    try {
      const execution = await owner.approve({
        scheduleId: found.approval.scheduleId,
        tokenId: found.intent.tokenOut,
        amountInHbar: found.intent.amountIn,
        minAmountOut: BigInt(found.approval.minAmountOut),
      });
      clearStatusCache();
      const [row] = await db
        .update(approvals)
        .set({ txId: execution.txId, txStatus: execution.status, decidedAt: new Date() })
        .where(eq(approvals.id, id))
        .returning();
      return { approval: row, execution };
    } catch (err) {
      // Nothing was recorded as signed: give the request back to the owner.
      await db.update(approvals).set({ status: "pending" }).where(eq(approvals.id, id));
      app.log.error(err);
      throw new HttpError(502, "The approval could not be signed on Hedera. It is still pending; try again.");
    }
  });
};
