import { getToken } from "@alter/chain";
import { CardInputSchema, CardStatusUpdateSchema, renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { cardFromExtraction, type KnownToken } from "../compile.js";
import { HttpError, requireDb, type AppDeps } from "../deps.js";

const { cards, charters } = schema;

const CardParamsSchema = z.object({ id: z.uuid() });
const CompileBodySchema = z.object({ text: z.string().trim().min(3).max(1000) });
const CreateBodySchema = CardInputSchema.extend({ arm: z.boolean().optional() });

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => t.symbol)
    .catch(() => tokenId);

export const cardRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const present = async (row: typeof cards.$inferSelect) => {
    const tokenSymbol = await symbolOf(row.action.tokenOut);
    return { ...row, tokenSymbol, sentence: renderCard(row, tokenSymbol) };
  };

  app.get("/cards", async () => {
    const rows = await requireDb(deps).select().from(cards).orderBy(desc(cards.createdAt));
    return { cards: await Promise.all(rows.map(present)) };
  });

  /**
   * Turn the owner's plain text into a card. Nothing is saved and nothing is
   * armed here: the owner reads the sentence and approves it with POST /cards.
   * The LLM only extracts fields; it cannot arm a card or approve a trade.
   */
  app.post("/cards/compile", async (req) => {
    const { text } = CompileBodySchema.parse(req.body);
    if (!deps.extract) throw new HttpError(503, "Card compiling needs LLM_API_KEY in .env.");

    // Tokens the owner may name by symbol: the ones in their Charter, plus SAUCE from .env.
    const [charter] = await requireDb(deps).select().from(charters).orderBy(desc(charters.version)).limit(1);
    const ids = new Set([...(charter?.allowedTokens ?? []), ...(charter?.bannedTokens ?? [])]);
    if (process.env.SAUCE_TOKEN_ID) ids.add(process.env.SAUCE_TOKEN_ID);
    const known: KnownToken[] = await Promise.all(
      [...ids].map(async (tokenId) => ({ tokenId, symbol: await symbolOf(tokenId) })),
    );

    let extraction;
    try {
      extraction = await deps.extract(text);
    } catch (err) {
      app.log.error(err);
      throw new HttpError(502, "The language model could not read the card. Try again, or rephrase it.");
    }
    return cardFromExtraction(text, extraction, known);
  });

  /** Save a compiled card. `arm: true` is the owner's approval: the card starts armed. */
  app.post("/cards", async (req, reply) => {
    const { arm, ...input } = CreateBodySchema.parse(req.body);
    const [row] = await requireDb(deps)
      .insert(cards)
      .values({ ...input, status: arm ? "armed" : "draft" })
      .returning();
    return reply.status(201).send({ card: await present(row!) });
  });

  /** Arm, pause or return a card to draft. */
  app.patch("/cards/:id/status", async (req) => {
    const { id } = CardParamsSchema.parse(req.params);
    const { status } = CardStatusUpdateSchema.parse(req.body);
    const [row] = await requireDb(deps)
      .update(cards)
      .set({ status, updatedAt: new Date() })
      .where(eq(cards.id, id))
      .returning();
    if (!row) throw new HttpError(404, "No card with that ID.");
    return { card: await present(row) };
  });
};
