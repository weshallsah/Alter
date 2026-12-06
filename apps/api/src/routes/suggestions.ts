import { CardInputSchema, evidenceSentence, renderCard, safeTokenSymbol, type Call } from "@alter/core";
import { schema } from "@alter/db";
import { and, asc, eq, gt } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { findVault, setTokenAllowedCall } from "../vaults.js";
import { createConfirmedCard } from "./cards.js";

// Rules Alter found on its own in token prices (the worker writes them, see apps/worker/src/suggest.ts).
// The owner accepts one, which arms it as a normal card through the same checks as POST /cards, or dismisses it.

const { cards, suggestions, suggestionRuns } = schema;
const ParamsSchema = z.object({ id: z.uuid() });
type SuggestionRow = typeof suggestions.$inferSelect;

export const suggestionRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const symbolOf = (tokenId: string) =>
    chain
      .getToken(tokenId)
      .then((t) => safeTokenSymbol(t.symbol, tokenId))
      .catch(() => tokenId);

  const present = async (row: SuggestionRow, waiting: { cardId: string; calls: Call[] } | null = null) => {
    const tokenSymbol = await symbolOf(row.tokenId);
    return {
      /** Set when the owner accepted it but has not yet signed the token allow: the card to resume. */
      waiting,
      id: row.id,
      tokenId: row.tokenId,
      tokenSymbol,
      side: row.side,
      conditions: row.conditions,
      action: row.action,
      sentence: renderCard(row, tokenSymbol),
      evidence: row.evidence,
      evidenceSentence: evidenceSentence(row.evidence, row.side),
      createdAt: row.createdAt.toISOString(),
      refreshedAt: row.refreshedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  };

  /** A pending, unexpired suggestion of the owner, or a plain-words refusal. */
  async function ownPending(accountId: string, id: string): Promise<SuggestionRow> {
    const [row] = await requireDb(deps)
      .select()
      .from(suggestions)
      .where(and(eq(suggestions.id, id), eq(suggestions.ownerAccountId, accountId)));
    if (!row) throw new HttpError(404, "No suggestion with that ID.");
    if (row.status === "accepted") throw new HttpError(409, "You already accepted this suggestion. It is in Your cards.");
    if (row.status === "dismissed") throw new HttpError(409, "You dismissed this suggestion.");
    if (row.status === "expired" || row.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(409, "This suggestion has expired: the prices no longer back it. Alter looks again every few hours.");
    }
    return row;
  }

  /**
   * The owner's pending suggestions, best first, and when Alter last looked. An accepted suggestion whose card
   * still waits for the token-allow signature stays listed (first, with `waiting`), so a cancelled wallet
   * prompt can be picked up again.
   */
  app.get("/suggestions", async (req) => {
    const accountId = requireAccount(deps, req);
    const db = requireDb(deps);
    const [rows, unsigned, runs] = await Promise.all([
      db
        .select()
        .from(suggestions)
        .where(and(eq(suggestions.ownerAccountId, accountId), eq(suggestions.status, "pending"), gt(suggestions.expiresAt, new Date())))
        .orderBy(asc(suggestions.createdAt)),
      db
        .select({ suggestion: suggestions })
        .from(suggestions)
        .innerJoin(cards, eq(suggestions.cardId, cards.id))
        .where(and(eq(suggestions.ownerAccountId, accountId), eq(suggestions.status, "accepted"), eq(cards.status, "pending_allow")))
        .orderBy(asc(suggestions.createdAt)),
      db.select().from(suggestionRuns).where(eq(suggestionRuns.ownerAccountId, accountId)),
    ]);
    // Best first: the same order the worker picked them in.
    rows.sort((a, b) => b.evidence.winRate - a.evidence.winRate || b.evidence.medianMovePct - a.evidence.medianMovePct);
    const vault = unsigned.length ? await findVault(db, accountId) : null;
    const waiting = vault
      ? await Promise.all(
          unsigned.map(async ({ suggestion: s }) =>
            present(s, { cardId: s.cardId!, calls: [setTokenAllowedCall(vault, { tokenId: s.tokenId, symbol: await symbolOf(s.tokenId) }, true)] }),
          ),
        )
      : [];
    return { suggestions: [...waiting, ...(await Promise.all(rows.map((r) => present(r))))], lastRunAt: runs[0]?.ranAt.toISOString() ?? null };
  });

  /**
   * Accept: arm the suggestion as a card, exactly as POST /cards would. When the vault does not allow the token
   * yet the card waits as pending_allow and `calls` holds the setTokenAllowed to sign. Either way the suggestion
   * is marked accepted with its card, in the same transaction.
   */
  app.post("/suggestions/:id/accept", async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const { id } = ParamsSchema.parse(req.params);
    const row = await ownPending(accountId, id);
    const tokenSymbol = await symbolOf(row.tokenId);
    const input = CardInputSchema.parse({ sourceText: `Suggested by Alter: ${renderCard(row, tokenSymbol)}`, conditions: row.conditions, action: row.action });
    const { row: card, calls } = await createConfirmedCard(deps, chain, accountId, input, async (tx, created) => {
      const done = await tx
        .update(suggestions)
        .set({ status: "accepted", cardId: created.id, decidedAt: new Date() })
        .where(and(eq(suggestions.id, id), eq(suggestions.status, "pending")))
        .returning({ id: suggestions.id });
      // Accepted twice at once: the second one saves nothing.
      if (!done.length) throw new HttpError(409, "This suggestion was just accepted or dismissed.");
    });
    return reply.status(201).send({ card: { ...card, tokenSymbol, sentence: renderCard(card, tokenSymbol) }, calls });
  });

  /** Dismiss: Alter does not offer the same rule again for 30 days. */
  app.post("/suggestions/:id/dismiss", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = ParamsSchema.parse(req.params);
    const db = requireDb(deps);
    const [row] = await db
      .select({ status: suggestions.status })
      .from(suggestions)
      .where(and(eq(suggestions.id, id), eq(suggestions.ownerAccountId, accountId)));
    if (!row) throw new HttpError(404, "No suggestion with that ID.");
    if (row.status === "accepted") throw new HttpError(409, "You already accepted this suggestion. Pause or delete the card instead.");
    if (row.status !== "dismissed") {
      await db.update(suggestions).set({ status: "dismissed", decidedAt: new Date() }).where(eq(suggestions.id, id));
    }
    return { suggestion: { id, status: "dismissed" as const } };
  });
};
