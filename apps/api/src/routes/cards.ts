import { idToAddress, type Address } from "@alter/chain";
import { ConfirmInputSchema, renderCard, safeTokenSymbol } from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { charterAllowToken, requireVault } from "../vaults.js";

const { cards } = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type CardRow = typeof cards.$inferSelect;

const CardParamsSchema = z.object({ id: z.uuid() });
/** A card is created by arming or rejecting a habit (see habits.ts). Here the owner can only pause or re-arm it. */
const StatusBodySchema = z.object({ status: z.enum(["armed", "paused"]) });

/** Arm one card: any other armed card of the same owner and token is paused first (one armed card per token). */
export async function armCard(tx: Tx, card: CardRow): Promise<CardRow> {
  await tx
    .update(cards)
    .set({ status: "paused", updatedAt: new Date() })
    .where(
      and(
        eq(cards.ownerAccountId, card.ownerAccountId),
        eq(cards.status, "armed"),
        ne(cards.id, card.id),
        sql`${cards.action}->>'tokenOut' = ${card.action.tokenOut}`,
      ),
    );
  const [updated] = await tx.update(cards).set({ status: "armed", updatedAt: new Date() }).where(eq(cards.id, card.id)).returning();
  return updated!;
}

/** Re-read the chain a few times: the mirror node shows a signed transaction a few seconds after consensus. */
export async function eventually(deps: AppDeps, check: () => Promise<boolean>, attempts = 5): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return true;
    if (i < attempts - 1) await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(1500);
  }
  return false;
}

export const cardRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const symbolOf = (tokenId: string) =>
    chain
      .getToken(tokenId)
      .then((t) => safeTokenSymbol(t.symbol, tokenId))
      .catch(() => tokenId);
  const present = async (row: CardRow) => {
    const tokenSymbol = await symbolOf(row.action.tokenOut);
    return { ...row, tokenSymbol, sentence: renderCard(row, tokenSymbol) };
  };

  async function ownCard(db: Db | Tx, accountId: string, id: string): Promise<CardRow> {
    const [row] = await db
      .select()
      .from(cards)
      .where(and(eq(cards.id, id), eq(cards.ownerAccountId, accountId)));
    if (!row) throw new HttpError(404, "No card with that ID.");
    return row;
  }

  app.get("/cards", async (req) => {
    const accountId = requireAccount(deps, req);
    const rows = await requireDb(deps)
      .select()
      .from(cards)
      .where(and(eq(cards.ownerAccountId, accountId), ne(cards.status, "rejected")))
      .orderBy(desc(cards.createdAt));
    return { cards: await Promise.all(rows.map(present)) };
  });

  /** Pause or re-arm a card. */
  app.patch("/cards/:id/status", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = CardParamsSchema.parse(req.params);
    const { status } = StatusBodySchema.parse(req.body);
    const row = await requireDb(deps).transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status === "rejected") throw new HttpError(409, "This habit was rejected. Arm it again from Habits.");
      if (current.status === "pending_allow") throw new HttpError(409, "This card waits for its token to be allowed in your vault. Confirm that first.");
      if (status === "armed") return armCard(tx, current);
      const [updated] = await tx.update(cards).set({ status, updatedAt: new Date() }).where(eq(cards.id, id)).returning();
      return updated!;
    });
    return { card: await present(row) };
  });

  /** After the browser signed setTokenAllowed: check the vault allows the token, then arm the card. */
  app.post("/cards/:id/confirm", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = CardParamsSchema.parse(req.params);
    ConfirmInputSchema.parse(req.body);
    const db = requireDb(deps);
    const card = await ownCard(db, accountId, id);
    if (card.status === "armed") return { card: await present(card) };
    if (card.status !== "pending_allow") throw new HttpError(409, `This card is ${card.status}, not waiting for confirmation.`);
    const vault = await requireVault(db, accountId);
    const token = idToAddress(card.action.tokenOut);
    const allowed = await eventually(deps, () => chain.isTokenAllowed(vault.address as Address, token));
    if (!allowed) {
      throw new HttpError(409, "Your vault does not allow this token yet. If you just signed, wait a few seconds and confirm again.");
    }
    const row = await db.transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status !== "pending_allow") return current;
      const armed = await armCard(tx, current);
      await charterAllowToken(tx, accountId, card.action.tokenOut);
      return armed;
    });
    return { card: await present(row) };
  });
};
