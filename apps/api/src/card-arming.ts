import { schema, type Db } from "@alter/db";
import { eq } from "drizzle-orm";

const { cards } = schema;

/** What the one-card-per-token rule needs to know about a card. */
export interface ArmableCard {
  id: string;
  status: string;
  action: { tokenOut: string };
}

/**
 * One armed card per token, whatever made it (a habit or the owner's text):
 * the cards to pause when a card for `tokenId` is armed. `keepId` is the card
 * being armed, when it already exists.
 */
export function cardsToPause<C extends ArmableCard>(all: C[], tokenId: string, keepId?: string): C[] {
  return all.filter((c) => c.status === "armed" && c.action.tokenOut === tokenId && c.id !== keepId);
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Pause every other armed card for `tokenId`, inside the caller's transaction.
 * The only place this rule lives: POST /cards, PATCH /cards/:id/status and
 * POST /habits/arm all call it. Returns the IDs it paused.
 */
export async function pauseOtherArmedCards(tx: Tx, tokenId: string, keepId?: string): Promise<string[]> {
  const others = cardsToPause(await tx.select().from(cards).where(eq(cards.status, "armed")), tokenId, keepId);
  for (const c of others) await tx.update(cards).set({ status: "paused", updatedAt: new Date() }).where(eq(cards.id, c.id));
  return others.map((c) => c.id);
}
