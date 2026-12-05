import { demoMode, getToken, networkName } from "@alter/chain";
import { CardInputSchema, renderCard, safeTokenSymbol } from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { pauseOtherArmedCards } from "../card-arming.js";
import { cardMetrics, emptyMetrics, evidenceFromHabit } from "../card-metrics.js";
import { cardFromExtraction, type KnownToken } from "../compile.js";
import { HttpError, requireDb, type AppDeps } from "../deps.js";
import { vaultTokens } from "../tokens.js";

const { cards, charters, decisions, intents } = schema;

const CardParamsSchema = z.object({ id: z.uuid() });
/** Pause or re-arm a card. Cards are created from a habit (habits.ts) or from a confirmed compile (POST /cards). */
const StatusBodySchema = z.object({ status: z.enum(["armed", "paused"]) });
const CompileBodySchema = z.object({ text: z.string().trim().min(3).max(1000) });
/**
 * A card the owner has read and confirmed. `confirmed: true` is the owner's act of
 * arming it; without it nothing is saved. The body is a CardInput and nothing else:
 * no habit, no evidence hash, no status.
 */
const CreateBodySchema = CardInputSchema.extend({ confirmed: z.literal(true) }).strict();

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => safeTokenSymbol(t.symbol, tokenId))
    .catch(() => tokenId);

export const cardRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const present = async (row: typeof cards.$inferSelect) => {
    const tokenSymbol = await symbolOf(row.action.tokenOut);
    return { ...row, tokenSymbol, sentence: renderCard(row, tokenSymbol) };
  };

  /**
   * Every card the owner has not rejected, each with:
   * - `metrics`: operational counts from the decisions table (fires and what happened to them; never profit);
   * - `evidence`: for a history-learned card, the trades it rests on and its backtest counts. Null for chat-taught cards.
   */
  app.get("/cards", async () => {
    const db = requireDb(deps);
    const [rows, events] = await Promise.all([
      db.select().from(cards).orderBy(desc(cards.createdAt)),
      db
        .select({ cardId: intents.cardId, event: decisions.event, verdict: decisions.verdict, createdAt: decisions.createdAt })
        .from(decisions)
        .innerJoin(intents, eq(decisions.intentId, intents.id)),
    ]);
    const metrics = cardMetrics(events);
    return {
      cards: await Promise.all(
        rows
          .filter((r) => r.status !== "rejected")
          .map(async (r) => ({
            ...(await present(r)),
            metrics: metrics.get(r.id) ?? emptyMetrics(),
            // A card learned from seeded demo trades shows that evidence only in demo mode.
            ...(r.seeded && !demoMode()
              ? { evidence: null, evidenceSource: "seeded-hidden" as const }
              : {
                  evidence: r.evidence ?? (r.habit ? evidenceFromHabit(r.habit) : null),
                  evidenceSource: r.evidence ? ("recorded" as const) : r.habit ? ("habit" as const) : null,
                }),
          })),
      ),
    };
  });

  /**
   * Chat-taught cards, step 1: turn the owner's plain text into a CardInput, or into
   * questions when a required field is missing. Nothing is saved or armed here: the
   * owner reads the card and the assumptions, then confirms it with POST /cards.
   * The LLM only fills CardInput fields; it cannot arm a card or start a trade.
   */
  app.post("/cards/compile", async (req) => {
    const { text } = CompileBodySchema.parse(req.body);
    if (!deps.extract) throw new HttpError(503, "Card compiling needs LLM_API_KEY in .env.");

    // Tokens the owner may name by symbol: the vault's allowlist (read from the chain) and the ones in their Charter.
    const [charter] = await requireDb(deps).select().from(charters).orderBy(desc(charters.version)).limit(1);
    const onChain = await vaultTokens().catch((err) => {
      app.log.warn(err);
      return [];
    });
    const known: KnownToken[] = onChain.map((t) => ({ tokenId: t.tokenId, symbol: t.symbol }));
    const more = [...(charter?.allowedTokens ?? []), ...(charter?.bannedTokens ?? [])].filter((id) => !known.some((k) => k.tokenId === id));
    known.push(...(await Promise.all(more.map(async (tokenId) => ({ tokenId, symbol: await symbolOf(tokenId) })))));

    let extraction;
    try {
      extraction = await deps.extract(text);
    } catch (err) {
      app.log.error(err);
      throw new HttpError(502, "The language model could not read the card. Try again, or rephrase it.");
    }
    return cardFromExtraction(text, extraction, known);
  });

  /**
   * Chat-taught cards, step 2: save the card the owner confirmed, armed. Like arming a
   * habit, it pauses any other armed card for the same token. From here it runs only
   * through the worker's matchCard() and evaluate(), the same path as every card.
   */
  app.post("/cards", async (req, reply) => {
    const { confirmed: _confirmed, ...input } = CreateBodySchema.parse(req.body);
    const db = requireDb(deps);
    await getToken(input.action.tokenOut).catch(() => {
      throw new HttpError(400, `Token ${input.action.tokenOut} was not found on Hedera ${networkName()}.`);
    });
    const row = await db.transaction(async (tx) => {
      await pauseOtherArmedCards(tx, input.action.tokenOut);
      const [created] = await tx
        .insert(cards)
        .values({ sourceText: input.sourceText, conditions: input.conditions, action: input.action, status: "armed" })
        .returning();
      return created!;
    });
    return reply.status(201).send({ card: await present(row) });
  });

  /** Pause or re-arm a card. */
  app.patch("/cards/:id/status", async (req) => {
    const { id } = CardParamsSchema.parse(req.params);
    const { status } = StatusBodySchema.parse(req.body);
    const row = await requireDb(deps).transaction(async (tx) => {
      const [current] = await tx.select().from(cards).where(eq(cards.id, id));
      if (!current) throw new HttpError(404, "No card with that ID.");
      if (current.status === "rejected") throw new HttpError(409, "This habit was rejected. Arm it again from the Habits panel.");
      if (status === "armed") await pauseOtherArmedCards(tx, current.action.tokenOut, id);
      const [updated] = await tx.update(cards).set({ status, updatedAt: new Date() }).where(eq(cards.id, id)).returning();
      return updated!;
    });
    return { card: await present(row) };
  });
};
