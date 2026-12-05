import { hashscanTopic, hashscanTx, mirrorUrl } from "@alter/chain";
import { renderCard } from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { requireAccount, requireDb, type AppDeps } from "../deps.js";

const { cards, decisions, intents } = schema;
const QuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

/** Links that let anyone check a decision without trusting this server. */
export function proofLinks(txId: string | null, hcsSequence: number | null) {
  const topicId = process.env.HCS_TOPIC_ID;
  const logged = Boolean(topicId) && hcsSequence !== null;
  return {
    txUrl: txId ? hashscanTx(txId) : null,
    hcsUrl: logged ? hashscanTopic(topicId!) : null,
    hcsMessageUrl: logged ? `${mirrorUrl()}/api/v1/topics/${topicId}/messages/${hcsSequence}` : null,
  };
}

// Read-only on purpose: decisions are append-only and written by the worker.
export const decisionRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/decisions", async (req) => {
    const accountId = requireAccount(deps, req);
    const { limit } = QuerySchema.parse(req.query);
    const rows = await requireDb(deps)
      .select({ decision: decisions, intent: intents, card: cards })
      .from(decisions)
      .innerJoin(intents, eq(decisions.intentId, intents.id))
      .innerJoin(cards, eq(intents.cardId, cards.id))
      .where(eq(cards.ownerAccountId, accountId))
      .orderBy(desc(decisions.id))
      .limit(limit);
    return {
      decisions: rows.map(({ decision, intent, card }) => ({
        ...decision,
        ...proofLinks(decision.txId, decision.hcsSequence),
        intent: {
          id: intent.id,
          hash: intent.hash,
          /** "buy" or "sell". */
          side: intent.side ?? "buy",
          tokenOut: intent.tokenOut,
          tokenOutSymbol: intent.tokenOutSymbol,
          /** HBAR spent (buy) or expected to arrive (sell). */
          amountIn: intent.amountIn,
          /** A sale's size in whole tokens; null for a buy. */
          tokenAmount: intent.tokenAmount,
          expectedSlippageBps: intent.expectedSlippageBps,
          reason: intent.reason,
        },
        card: {
          id: card.id,
          sentence: renderCard(card, intent.tokenOutSymbol ?? undefined),
          sourceText: card.sourceText,
        },
      })),
    };
  });
};
