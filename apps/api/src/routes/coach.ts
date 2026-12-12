import { renderCard, safeTokenSymbol, type CoachFinding } from "@alter/core";
import { schema } from "@alter/db";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { latestCharter } from "../vaults.js";
import { assertCanArm } from "./cards.js";

// What the coach found the owner doing wrong (the worker writes it, see apps/worker/src/coach.ts and
// docs/coach/contract.md §5). The owner applies the fix with one tap, or dismisses it. Nothing here signs anything:
// a fix that changes the vault or the Charter is handed back as the block the owner signs it in.

const { cards, coachFindings } = schema;
/** Keys are `<cardId>:<check>` or `owner:<check>`, URL-encoded in the path. */
const ParamsSchema = z.object({ key: z.string().regex(/^(owner|[0-9a-f-]{36}):[a-z_]+$/) });
const SOURCE_PREFIX = /^(Made by you|Suggested by Alter|Learned from your trades): /;

export const coachRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const symbolOf = (tokenId: string) =>
    chain
      .getToken(tokenId)
      .then((t) => safeTokenSymbol(t.symbol, tokenId))
      .catch(() => tokenId);

  async function ownOpen(accountId: string, key: string): Promise<CoachFinding> {
    const [row] = await requireDb(deps)
      .select()
      .from(coachFindings)
      .where(and(eq(coachFindings.ownerAccountId, accountId), eq(coachFindings.key, key)));
    if (!row) throw new HttpError(404, "Nothing to fix with that key.");
    if (row.status !== "open") throw new HttpError(409, `You already ${row.status} this.`);
    return row.finding;
  }

  const mark = (accountId: string, key: string, status: "applied" | "dismissed") =>
    requireDb(deps)
      .update(coachFindings)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(coachFindings.ownerAccountId, accountId), eq(coachFindings.key, key)));

  /**
   * The signed-in owner's open findings, most refusals first. The worker only looks again at owners with an armed card,
   * so a finding for a card that is gone, or an owner-wide one with no armed card left, is left out here.
   */
  app.get("/coach", async (req) => {
    const accountId = requireAccount(deps, req);
    const db = requireDb(deps);
    const rows = await db
      .select()
      .from(coachFindings)
      .where(and(eq(coachFindings.ownerAccountId, accountId), eq(coachFindings.status, "open")));
    const live = await db
      .select({ id: cards.id, status: cards.status })
      .from(cards)
      .where(and(eq(cards.ownerAccountId, accountId), inArray(cards.status, ["armed", "paused"])));
    const liveIds = new Set(live.map((c) => c.id));
    const anyArmed = live.some((c) => c.status === "armed");
    const findings = rows
      .map((r) => r.finding)
      // The worker looks again only while a card is armed: without one, a finding could not be kept up to date.
      .filter((f) => anyArmed && (f.cardId === null || liveIds.has(f.cardId)))
      .sort((a, b) => b.refusals - a.refusals || b.lastAt.localeCompare(a.lastAt));
    return { findings };
  });

  /**
   * Apply a finding's fix. resize and delete_card change the card here; raise_daily_cap and allow_token need the owner's
   * wallet, so they answer 200 with `sign`: what to set, for the page to open the Charter editor with it filled in.
   */
  app.post("/coach/:key/apply", async (req) => {
    const accountId = requireAccount(deps, req);
    const { key } = ParamsSchema.parse(req.params);
    const finding = await ownOpen(accountId, key);
    const fix = finding.fix;
    const db = requireDb(deps);

    // Fixes that change the Charter are signed by the owner: the answer says what to set, and the page opens the Charter
    // editor for it. The finding stays open; the worker clears it once the Charter no longer refuses.
    if (fix.kind === "raise_daily_cap") {
      const charter = await latestCharter(db, accountId);
      if (charter && fix.toEth <= charter.dailyCapAmount) {
        throw new HttpError(409, `Your daily cap is already ${charter.dailyCapAmount} ETH. Alter will look again in a few minutes.`);
      }
      return { applied: null, sign: { what: "daily_cap", toEth: fix.toEth, hint: `Tap the pencil next to Daily cap: it opens with ${fix.toEth} ETH filled in. Review it and sign in your wallet.` } };
    }
    if (fix.kind === "allow_token") {
      return { applied: null, sign: { what: "allow_token", tokenId: fix.tokenId, hint: `Tap the pencil next to Allowed stocks: ${finding.tokenSymbol ?? "this stock"} is already added. Review it and sign in your wallet.` } };
    }
    if (fix.kind === "none") throw new HttpError(409, "There is nothing to apply for this one.");

    const card = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(cards).where(and(eq(cards.id, fix.cardId), eq(cards.ownerAccountId, accountId)));
      if (!current || current.status === "rejected") throw new HttpError(404, "That card is gone.");
      if (fix.kind === "delete_card") {
        const [updated] = await tx.update(cards).set({ status: "rejected", updatedAt: new Date() }).where(eq(cards.id, current.id)).returning();
        return updated!;
      }
      // resize: only from the size the finding was made for, so a card changed since is not resized blind.
      const size = (current.action as { sizeAmount?: number }).sizeAmount;
      if (size !== fix.fromEth) throw new HttpError(409, "This card changed since Alter looked. It will look again in a few minutes.");
      const action = { ...current.action, sizeAmount: fix.toEth };
      if (current.status === "armed") await assertCanArm(tx, accountId, { conditions: current.conditions, action }, current.id);
      const symbol = await symbolOf(current.action.tokenOut);
      const prefix = SOURCE_PREFIX.exec(current.sourceText)?.[0] ?? "";
      const sourceText = `${prefix}${renderCard({ conditions: current.conditions, action }, symbol)}`;
      const [updated] = await tx.update(cards).set({ action, sourceText, updatedAt: new Date() }).where(eq(cards.id, current.id)).returning();
      return updated!;
    });
    await mark(accountId, key, "applied");
    return { applied: fix.kind, card: { id: card.id, status: card.status, sourceText: card.sourceText, action: card.action } };
  });

  /** Hide a finding until a newer refusal for the same thing comes in. */
  app.post("/coach/:key/dismiss", async (req) => {
    const accountId = requireAccount(deps, req);
    const { key } = ParamsSchema.parse(req.params);
    await ownOpen(accountId, key);
    await mark(accountId, key, "dismissed");
    return { key, status: "dismissed" as const };
  });
};
