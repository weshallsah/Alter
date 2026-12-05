import { getToken } from "@alter/chain";
import { applyChange, CardInputSchema, renderCard, safeTokenSymbol, type CardAction, type CardChange, type CardConditions } from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireDb, type AppDeps } from "../deps.js";

const { cards, proposals } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
/**
 * Decline needs nothing more. Accept is the owner confirming the changed card, the same
 * act as confirming any card (POST /cards): without `confirmed: true` nothing changes.
 */
const BodySchema = z.discriminatedUnion("accept", [
  z.object({ accept: z.literal(false) }).strict(),
  z.object({ accept: z.literal(true), confirmed: z.literal(true) }).strict(),
]);

interface ChangeableCard {
  sourceText: string;
  status: string;
  conditions: CardConditions;
  action: CardAction;
}

/**
 * The card after an accepted suggestion, checked the way every card is checked (CardInputSchema).
 * Refused when the card changed since the suggestion was made, so the owner never confirms a
 * change to a card that is no longer the one they were shown.
 */
export function acceptedCard(card: ChangeableCard, change: Pick<CardChange, "field" | "from" | "to">) {
  if (card.status === "rejected") throw new HttpError(409, "This card was rejected; the suggestion no longer applies.");
  if (change.field !== "action.sizeAmount") throw new HttpError(400, `Unknown change "${change.field}".`);
  if (card.action.sizeAmount !== change.from) {
    throw new HttpError(409, `The card's size is now ${card.action.sizeAmount} HBAR, not ${change.from} HBAR as when this was suggested. Decline it; a new suggestion follows if the asks keep being rejected.`);
  }
  const changed = applyChange(card, change);
  const parsed = CardInputSchema.safeParse({ sourceText: changed.sourceText, conditions: changed.conditions, action: changed.action });
  if (!parsed.success) throw new HttpError(400, "The changed card would not be a valid card.");
  return parsed.data;
}

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => safeTokenSymbol(t.symbol, tokenId))
    .catch(() => tokenId);

/**
 * Rule changes the agent suggests after the owner rejected a card's asks twice
 * (a fixed rule in @alter/core, never a model). A suggestion is only a proposal:
 * nothing changes until the owner accepts it and confirms the changed card here.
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
          const symbol = await symbolOf(card.action.tokenOut);
          return {
            id: proposal.id,
            cardId: card.id,
            cardStatus: card.status,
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

  /** Accept (with the confirmed changed card): the card is updated and the worker logs the diff to HCS. Decline: nothing changes. */
  app.post("/proposals/:id", async (req) => {
    const { id } = ParamsSchema.parse(req.params);
    const body = BodySchema.parse(req.body);
    const db = requireDb(deps);

    return db.transaction(async (tx) => {
      const [proposal] = await tx
        .update(proposals)
        .set({ status: body.accept ? "accepted" : "declined", decidedAt: new Date() })
        .where(and(eq(proposals.id, id), eq(proposals.status, "pending")))
        .returning();
      if (!proposal) throw new HttpError(409, "This suggestion was already answered, or does not exist.");
      if (!body.accept) return { proposal, card: null };

      const [card] = await tx.select().from(cards).where(eq(cards.id, proposal.cardId));
      if (!card) throw new HttpError(404, "The card no longer exists.");
      const next = acceptedCard(card, proposal.change); // throws, and the transaction rolls back, if stale or invalid
      const [updated] = await tx.update(cards).set({ action: next.action, updatedAt: new Date() }).where(eq(cards.id, card.id)).returning();
      return { proposal, card: updated };
    });
  });
};
