import { getToken } from "@alter/chain";
import { applyChange, renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireDb, type AppDeps } from "../deps.js";

const { cards, proposals } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
const BodySchema = z.object({ accept: z.boolean() });

/**
 * Rule changes the agent suggests after the owner rejected a card's asks twice.
 * A suggestion changes nothing until the owner confirms it here.
 */
export const proposalRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/proposals", async () => {
    const rows = await requireDb(deps)
      .select({ proposal: proposals, card: cards })
      .from(proposals)
      .innerJoin(cards, eq(proposals.cardId, cards.id))
      .where(eq(proposals.status, "pending"))
      .orderBy(desc(proposals.createdAt));
    return {
      proposals: await Promise.all(
        rows.map(async ({ proposal, card }) => {
          const symbol = await getToken(card.action.tokenOut)
            .then((t) => t.symbol)
            .catch(() => card.action.tokenOut);
          return {
            id: proposal.id,
            cardId: card.id,
            change: proposal.change,
            reason: proposal.reason,
            currentSentence: renderCard(card, symbol),
            proposedSentence: renderCard(applyChange(card, proposal.change), symbol),
            createdAt: proposal.createdAt,
          };
        }),
      ),
    };
  });

  /** Confirm: the card is updated and the worker logs the diff to HCS. Decline: nothing changes. */
  app.post("/proposals/:id", async (req) => {
    const { id } = ParamsSchema.parse(req.params);
    const { accept } = BodySchema.parse(req.body);
    const db = requireDb(deps);

    return db.transaction(async (tx) => {
      const [proposal] = await tx
        .update(proposals)
        .set({ status: accept ? "accepted" : "declined", decidedAt: new Date() })
        .where(and(eq(proposals.id, id), eq(proposals.status, "pending")))
        .returning();
      if (!proposal) throw new HttpError(409, "This suggestion was already answered, or does not exist.");
      if (!accept) return { proposal, card: null };

      const [card] = await tx.select().from(cards).where(eq(cards.id, proposal.cardId));
      if (!card) throw new HttpError(404, "The card no longer exists.");
      const [updated] = await tx
        .update(cards)
        .set({ action: applyChange(card, proposal.change).action, updatedAt: new Date() })
        .where(eq(cards.id, card.id))
        .returning();
      return { proposal, card: updated };
    });
  });
};
