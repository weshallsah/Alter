import type { Address } from "@alter/chain";
import {
  type CardInput,
  CardInputSchema,
  ConfirmInputSchema,
  canonicalTokenId,
  isSellAction,
  renderCard,
  safeTokenSymbol,
  sameTokenId,
  sideOf,
  type Call,
  type CardAction,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { cardMetrics, emptyMetrics } from "../card-metrics.js";
import { chainOf, type ChainOps } from "../chain.js";
import { cardFromExtraction, plainIssues, type KnownToken } from "../compile.js";
import { HttpError, requireAccount, requireDb, type AppDeps } from "../deps.js";
import { limited } from "../rate-limit.js";
import { charterAllowToken, latestCharter, requirePool, requireVault, setTokenAllowedCall } from "../vaults.js";

const { cards, decisions, intents } = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type CardRow = typeof cards.$inferSelect;

const CardParamsSchema = z.object({ id: z.uuid() });
/** Pause or re-arm a card. Cards are created from a habit (habits.ts) or from a confirmed compile (POST /cards). */
const StatusBodySchema = z.object({ status: z.enum(["armed", "paused"]) });
/** The numbers an owner may change on a card they have: the move that fires it, its size (ETH per buy, % per sale), the wait. */
const EditBodySchema = z.object({ priceChangePct: z.number().finite(), sizeAmount: z.number().finite(), minMinutesSinceLastTrade: z.number().int() }).strict();
/** How a card's sentence starts: kept when its numbers change. */
const SOURCE_PREFIX = /^(Made by you|Suggested by Alter|Learned from your trades): /;
const CompileBodySchema = z.object({ text: z.string().trim().min(3).max(1000) });
/**
 * A card the owner has read and confirmed. `confirmed: true` is the owner's act of
 * arming it; without it nothing is saved. The body is a CardInput and nothing else:
 * no habit, no evidence hash, no status.
 */
const CreateBodySchema = CardInputSchema.extend({ confirmed: z.literal(true) }).strict();

/** A card's tokenOut equals `tokenId`, whatever the case it was saved in. */
export const tokenOutIs = (tokenId: string) => sql`lower(${cards.action}->>'tokenOut') = ${canonicalTokenId(tokenId)}`;

/** Whether the owner's Charter bans `tokenId`, however either is written. */
export const charterBans = (charter: { bannedTokens: string[] } | null, tokenId: string) =>
  (charter?.bannedTokens ?? []).some((t) => sameTokenId(t, tokenId));

/** Most cards one owner may have armed at once. Each is read every tick, and their buys share one daily cap. */
export const MAX_ARMED_CARDS = 10;

type Rule = Pick<CardRow, "conditions" | "action">;

/** The size of a card's trade, side included: "buy:2" (ETH) or "sell:25" (percent of the holding). */
const sizeKey = (a: CardAction) => (isSellAction(a) ? `sell:${a.sellPct}` : `buy:${a.sizeAmount}`);

/** Same token, same side and the same numbers: a second such card could only double a trade. */
export const sameRule = (a: Rule, b: Rule) =>
  sameTokenId(a.action.tokenOut, b.action.tokenOut) &&
  sizeKey(a.action) === sizeKey(b.action) &&
  a.conditions.priceChangePct === b.conditions.priceChangePct &&
  a.conditions.windowMin === b.conditions.windowMin &&
  a.conditions.minMinutesSinceLastTrade === b.conditions.minMinutesSinceLastTrade &&
  a.conditions.maxExposurePct === b.conditions.maxExposurePct;

/**
 * Whether `rule` may join the owner's armed cards: not an exact copy of one, and under MAX_ARMED_CARDS.
 * Takes the owner's lock first, so two arms at once cannot both pass. Cards on one token may run side by
 * side; the worker lets only one of them buy per price move.
 */
export async function assertCanArm(tx: Tx, ownerAccountId: string, rule: Rule, exceptId?: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cards:${ownerAccountId}`}))`);
  const armed = await tx
    .select({ id: cards.id, conditions: cards.conditions, action: cards.action })
    .from(cards)
    .where(and(eq(cards.ownerAccountId, ownerAccountId), eq(cards.status, "armed"), exceptId ? ne(cards.id, exceptId) : undefined));
  if (armed.some((c) => sameRule(c, rule))) {
    throw new HttpError(409, "A card with exactly these numbers is already on. Change a number to add another one.");
  }
  if (armed.length >= MAX_ARMED_CARDS) {
    throw new HttpError(409, `You can have ${MAX_ARMED_CARDS} cards on at once. Pause one first.`);
  }
}

/**
 * Arm one card next to the owner's other armed cards. With `replaceHabit`, an earlier armed card drafted
 * from a habit on the same token and side is paused first: re-arming a habit swaps its card instead of adding one.
 */
export async function armCard(tx: Tx, card: CardRow, opts: { replaceHabit?: boolean } = {}): Promise<CardRow> {
  if (opts.replaceHabit) {
    await tx
      .update(cards)
      .set({ status: "paused", updatedAt: new Date() })
      .where(
        and(
          eq(cards.ownerAccountId, card.ownerAccountId),
          eq(cards.status, "armed"),
          ne(cards.id, card.id),
          isNotNull(cards.habit),
          sql`coalesce(${cards.habit}->>'side', 'buy') = ${sideOf(card.action)}`,
          tokenOutIs(card.action.tokenOut),
        ),
      );
  }
  await assertCanArm(tx, card.ownerAccountId, card, card.id);
  const [updated] = await tx.update(cards).set({ status: "armed", updatedAt: new Date() }).where(eq(cards.id, card.id)).returning();
  return updated!;
}

/** Re-read the chain a few times: a node may show a signed transaction a few seconds after it was sent. */
export async function eventually(deps: AppDeps, check: () => Promise<boolean>, attempts = 5): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return true;
    if (i < attempts - 1) await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(1500);
  }
  return false;
}

/**
 * Save a card the owner confirmed and arm it, or leave it pending_allow with the setTokenAllowed call the
 * browser must sign (then POST /cards/:id/confirm). Every check runs before anything is saved: the token
 * exists, the Charter does not ban it, it has a pool, and the card is not a
 * copy of an armed one nor over MAX_ARMED_CARDS. `after` runs inside the same transaction with the new row.
 */
export async function createConfirmedCard(
  deps: AppDeps,
  chain: ChainOps,
  accountId: string,
  input: CardInput,
  after?: (tx: Tx, row: CardRow) => Promise<void>,
): Promise<{ row: CardRow; calls: Call[] }> {
  const db = requireDb(deps);
  const vault = await requireVault(db, accountId);
  const tokenId = input.action.tokenOut;
  const token = await chain.getToken(tokenId).catch(() => {
    throw new HttpError(400, `Stock ${tokenId} was not found on Base Sepolia.`);
  });
  if (charterBans(await latestCharter(db, accountId), tokenId)) {
    throw new HttpError(409, "Your Charter bans this stock. Take it off the banned list first.");
  }
  await requirePool(chain, tokenId, safeTokenSymbol(token.symbol, tokenId));
  const allowed = await chain.isTokenAllowed(vault.address as Address, tokenId as Address);
  const calls: Call[] = allowed ? [] : [setTokenAllowedCall(vault, { tokenId, symbol: safeTokenSymbol(token.symbol, tokenId) }, true)];
  const row = await db.transaction(async (tx) => {
    // Refused before anything is saved, so the owner is never asked to sign for a card that cannot arm.
    await assertCanArm(tx, accountId, input);
    const [created] = await tx
      .insert(cards)
      .values({
        ownerAccountId: accountId,
        sourceText: input.sourceText,
        conditions: input.conditions,
        action: input.action,
        status: allowed ? "draft" : "pending_allow",
      })
      .returning();
    let out = created!;
    if (allowed) {
      out = await armCard(tx, created!);
      await charterAllowToken(tx, accountId, tokenId);
    }
    await after?.(tx, out);
    return out;
  });
  return { row, calls };
}

/**
 * Give a card new numbers in place: the same floors as a new card, and an armed card may not become a copy of another
 * armed one. Its sentence is written again from the new numbers, and `updatedAt` moves, so the agent's back-off for
 * refusals of the old numbers starts over. Used by POST /cards/:id/edit and by the coach's resize.
 */
export async function saveCardNumbers(tx: Tx, accountId: string, current: CardRow, next: Pick<CardRow, "conditions" | "action">, tokenSymbol: string): Promise<CardRow> {
  const sourceText = `${SOURCE_PREFIX.exec(current.sourceText)?.[0] ?? ""}${renderCard(next, tokenSymbol)}`;
  const checked = CardInputSchema.safeParse({ sourceText, conditions: next.conditions, action: next.action });
  if (!checked.success) throw new HttpError(400, plainIssues(checked.error).join(" "));
  if (current.status === "armed") await assertCanArm(tx, accountId, checked.data, current.id);
  const [updated] = await tx
    .update(cards)
    .set({ conditions: checked.data.conditions, action: checked.data.action, sourceText, updatedAt: new Date() })
    .where(eq(cards.id, current.id))
    .returning();
  return updated!;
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

  /**
   * Every card of the signed-in owner that is not rejected, each with:
   * - `metrics`: operational counts from the decisions table (fires and what happened to them; never profit);
   * - `evidence`: for a history-learned card, the trades it rests on and its backtest counts. Null for chat-taught cards.
   */
  app.get("/cards", async (req) => {
    const accountId = requireAccount(deps, req);
    const db = requireDb(deps);
    const [rows, events] = await Promise.all([
      db
        .select()
        .from(cards)
        .where(and(eq(cards.ownerAccountId, accountId), ne(cards.status, "rejected")))
        .orderBy(desc(cards.createdAt)),
      db
        .select({
          cardId: intents.cardId,
          intentId: decisions.intentId,
          event: decisions.event,
          verdict: decisions.verdict,
          txStatus: decisions.txStatus,
          createdAt: decisions.createdAt,
        })
        .from(decisions)
        .innerJoin(intents, eq(decisions.intentId, intents.id))
        .innerJoin(cards, eq(intents.cardId, cards.id))
        .where(eq(cards.ownerAccountId, accountId)),
    ]);
    const metrics = cardMetrics(events);
    return {
      cards: await Promise.all(
        rows.map(async (r) => ({
          ...(await present(r)),
          metrics: metrics.get(r.id) ?? emptyMetrics(),
          evidence: r.evidence ?? null,
          evidenceSource: r.evidence ? "recorded" : null,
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
  app.post("/cards/compile", limited(deps, "compile"), async (req) => {
    const accountId = requireAccount(deps, req);
    const { text } = CompileBodySchema.parse(req.body);
    if (!deps.extract) throw new HttpError(503, "Card compiling needs LLM_API_KEY in .env.");

    // Tokens the owner may name by symbol: the listed ones and the ones in their own Charter.
    const charter = await latestCharter(requireDb(deps), accountId);
    const listed = new Map((await chain.listedTokens()).map((t) => [t.tokenId, t.symbol]));
    const ids = new Set([...listed.keys(), ...(charter?.allowedTokens ?? []), ...(charter?.bannedTokens ?? [])].map(canonicalTokenId));
    const known: KnownToken[] = await Promise.all([...ids].map(async (tokenId) => ({ tokenId, symbol: listed.get(tokenId) ?? (await symbolOf(tokenId)) })));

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
   * Chat-taught cards, step 2: save the card the owner confirmed. It runs beside the owner's
   * other armed cards, also ones on the same token (see armCard). When the vault does not
   * allow the token yet, the card waits as pending_allow and `calls` holds the
   * setTokenAllowed the browser must sign (then POST /cards/:id/confirm).
   */
  app.post("/cards", async (req, reply) => {
    const accountId = requireAccount(deps, req);
    const body = CreateBodySchema.safeParse(req.body);
    // The card floors and ceilings are refused in plain words, so the owner knows what to change.
    if (!body.success) throw new HttpError(400, plainIssues(body.error).join(" "));
    const { confirmed: _confirmed, ...input } = body.data;
    const { row, calls } = await createConfirmedCard(deps, chain, accountId, input);
    return reply.status(201).send({ card: await present(row), calls });
  });

  /** Pause or re-arm a card. */
  app.patch("/cards/:id/status", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = CardParamsSchema.parse(req.params);
    const { status } = StatusBodySchema.parse(req.body);
    const row = await requireDb(deps).transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status === "rejected") throw new HttpError(409, "This habit was rejected. Arm it again from Habits.");
      if (current.status === "pending_allow") throw new HttpError(409, "This card waits for its stock to be allowed in your vault. Confirm that first.");
      if (status === "armed") return armCard(tx, current, { replaceHabit: current.habit !== null });
      const [updated] = await tx.update(cards).set({ status, updatedAt: new Date() }).where(eq(cards.id, id)).returning();
      return updated!;
    });
    return { card: await present(row) };
  });

  /**
   * Delete a card. The row stays, as "rejected", because its intents and decisions
   * point at it; every list already leaves rejected cards out and the agent only runs armed ones.
   * A card learned from a habit then shows under Rejected habits, where it can be armed again.
   * A pending ask for it stays in Approvals: the owner still answers it there.
   */
  app.post("/cards/:id/delete", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = CardParamsSchema.parse(req.params);
    const row = await requireDb(deps).transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status === "rejected") return current;
      const [updated] = await tx.update(cards).set({ status: "rejected", updatedAt: new Date() }).where(eq(cards.id, id)).returning();
      return updated!;
    });
    return { card: await present(row) };
  });

  /** Change a card's numbers (the Your cards pencil). Armed or paused cards only; it keeps its status. */
  app.post("/cards/:id/edit", async (req) => {
    const accountId = requireAccount(deps, req);
    const { id } = CardParamsSchema.parse(req.params);
    const body = EditBodySchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, plainIssues(body.error).join(" "));
    const e = body.data;
    const row = await requireDb(deps).transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status !== "armed" && current.status !== "paused") throw new HttpError(409, "Only a card that is on or paused can be changed.");
      const sell = current.action.side === "sell";
      // A buy fires on a drop and a sale on a rise: the sign follows the card, not the request.
      const move = Math.abs(e.priceChangePct) * (sell ? 1 : -1);
      const action = sell ? { ...current.action, sellPct: e.sizeAmount } : { ...current.action, sizeAmount: e.sizeAmount };
      const conditions = { ...current.conditions, priceChangePct: move, minMinutesSinceLastTrade: e.minMinutesSinceLastTrade };
      return saveCardNumbers(tx, accountId, current, { conditions, action } as Pick<CardRow, "conditions" | "action">, await symbolOf(current.action.tokenOut));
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
    const token = card.action.tokenOut as Address;
    const allowed = await eventually(deps, () => chain.isTokenAllowed(vault.address as Address, token));
    if (!allowed) {
      throw new HttpError(409, "Your vault does not allow this stock yet. If you just signed, wait a few seconds and confirm again.");
    }
    const row = await db.transaction(async (tx) => {
      const current = await ownCard(tx, accountId, id);
      if (current.status !== "pending_allow") return current;
      const armed = await armCard(tx, current, { replaceHabit: current.habit !== null });
      await charterAllowToken(tx, accountId, card.action.tokenOut);
      return armed;
    });
    return { card: await present(row) };
  });
};
