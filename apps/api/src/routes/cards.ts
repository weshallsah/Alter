import { getToken } from "@alter/chain";
import { renderCard, safeTokenSymbol } from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { HttpError, requireDb, type AppDeps } from "../deps.js";

const { cards } = schema;

const CardParamsSchema = z.object({ id: z.uuid() });
/** A card is created by arming or rejecting a habit (see habits.ts). Here the owner can only pause or re-arm it. */
const StatusBodySchema = z.object({ status: z.enum(["armed", "paused"]) });

const symbolOf = (tokenId: string) =>
  getToken(tokenId)
    .then((t) => safeTokenSymbol(t.symbol, tokenId))
    .catch(() => tokenId);

export const cardRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const present = async (row: typeof cards.$inferSelect) => {
    const tokenSymbol = await symbolOf(row.action.tokenOut);
    return { ...row, tokenSymbol, sentence: renderCard(row, tokenSymbol) };
  };

  app.get("/cards", async () => {
    const rows = await requireDb(deps).select().from(cards).orderBy(desc(cards.createdAt));
    return { cards: await Promise.all(rows.filter((r) => r.status !== "rejected").map(present)) };
  });

  /** Pause or re-arm a card. */
  app.patch("/cards/:id/status", async (req) => {
    const { id } = CardParamsSchema.parse(req.params);
    const { status } = StatusBodySchema.parse(req.body);
    const row = await requireDb(deps).transaction(async (tx) => {
      const [current] = await tx.select().from(cards).where(eq(cards.id, id));
      if (!current) throw new HttpError(404, "No card with that ID.");
      if (current.status === "rejected") throw new HttpError(409, "This habit was rejected. Arm it again from the Habits panel.");
      if (status === "armed") {
        // One armed card per token: arming this one pauses any other.
        const others = (await tx.select().from(cards).where(eq(cards.status, "armed"))).filter(
          (c) => c.id !== id && c.action.tokenOut === current.action.tokenOut,
        );
        for (const c of others) await tx.update(cards).set({ status: "paused", updatedAt: new Date() }).where(eq(cards.id, c.id));
      }
      const [updated] = await tx.update(cards).set({ status, updatedAt: new Date() }).where(eq(cards.id, id)).returning();
      return updated!;
    });
    return { card: await present(row) };
  });
};
