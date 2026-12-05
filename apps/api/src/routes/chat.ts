import { getToken } from "@alter/chain";
import { renderCard, safeTokenSymbol } from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chatPrompt, chatRecords, finalizeReply, type ChatSources } from "../chat.js";
import { HttpError, requireDb, type AppDeps } from "../deps.js";

const { cards, charters, decisions, intents } = schema;
const BodySchema = z.object({ question: z.string().trim().min(2).max(1000) }).strict();
/** How many recent decisions the answer can draw on. */
const DECISIONS = 60;

/** The part of GET /status the chat reads. */
interface StatusView {
  wallet: { balanceHbar: number; spentToday: number; dailyCap: number; perTradeLimit: number; paused: boolean } | null;
  worker: { agentKey?: { state: string } } | null;
}

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => safeTokenSymbol(t.symbol, tokenId))
    .catch(() => tokenId);

/**
 * Chat with the agent, read only. The route reads decisions, cards, the Charter, the wallet (GET /status) and metrics,
 * passes them to the model as data, and checks the answer in code (see chat.ts). It has no
 * write path: it cannot trade, arm a card or change policy, whatever the model says.
 */
export const chatRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.post("/chat", async (req) => {
    const { question } = BodySchema.parse(req.body);
    if (!deps.ask) throw new HttpError(503, "Chat needs LLM_API_KEY in .env.");
    const db = requireDb(deps);

    const [decisionRows, cardRows, [charter], metricsRes, statusRes] = await Promise.all([
      db
        .select({ d: decisions, i: intents })
        .from(decisions)
        .innerJoin(intents, eq(decisions.intentId, intents.id))
        .orderBy(desc(decisions.id))
        .limit(DECISIONS),
      db.select().from(cards).orderBy(desc(cards.createdAt)),
      db.select().from(charters).orderBy(desc(charters.version)).limit(1),
      app.inject({ method: "GET", url: "/metrics" }),
      app.inject({ method: "GET", url: "/status" }),
    ]);

    const symbols = new Map<string, string>();
    for (const id of new Set([...cardRows.map((c) => c.action.tokenOut), ...decisionRows.map((r) => r.i.tokenOut)])) symbols.set(id, await symbolOf(id));

    const status = statusRes.statusCode === 200 ? (statusRes.json() as StatusView) : null;
    const w = status?.wallet ?? null;
    const now = new Date();
    const sources: ChatSources = {
      decisions: decisionRows.map(({ d, i }) => ({
        id: d.id,
        event: d.event,
        verdict: d.verdict,
        failedCheck: d.failedCheck,
        explanation: d.explanation,
        txId: d.txId,
        txStatus: d.txStatus,
        createdAt: d.createdAt,
        cardId: i.cardId,
        amountIn: i.amountIn,
        token: safeTokenSymbol(i.tokenOutSymbol ?? "", i.tokenOut) || symbols.get(i.tokenOut) || i.tokenOut,
      })),
      cards: cardRows.map((c) => ({ id: c.id, status: c.status, sentence: renderCard(c, symbols.get(c.action.tokenOut) ?? c.action.tokenOut), createdAt: c.createdAt })),
      charter: charter ?? null,
      wallet: w
        ? {
            balanceHbar: w.balanceHbar,
            spentToday: w.spentToday,
            dailyCap: w.dailyCap,
            perTradeLimit: w.perTradeLimit,
            paused: w.paused,
            agentKey: status?.worker?.agentKey?.state === "revoked" ? "revoked by the owner" : status?.worker?.agentKey?.state === "other" ? "given to another account" : null,
          }
        : null,
      now,
      metrics:
        metricsRes.statusCode === 200
          ? { value: (metricsRes.json() as { metrics: unknown }).metrics }
          : { error: ((metricsRes.json() as { error?: string }).error ?? `HTTP ${metricsRes.statusCode}`) },
    };
    const records = chatRecords(sources);

    let reply;
    try {
      reply = await deps.ask(chatPrompt(question, records, now));
    } catch (err) {
      app.log.error(err);
      throw new HttpError(502, "The assistant could not answer just now. Try again in a moment.");
    }
    return finalizeReply(reply, records, question);
  });
};
