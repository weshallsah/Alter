import { createHash } from "node:crypto";
import { basescanTx, type Address } from "@alter/chain";
import {
  AccountIdSchema,
  BuyActionSchema,
  CardConditionsSchema,
  SellActionSchema,
  TradeSideSchema,
  isSellAction,
  type TradeSide,
  TokenIdSchema,
  safeTokenSymbol,
  extractHabits,
  habitEvidenceHashInput,
  habitSentence,
  habitToCard,
  renderCard,
  replayCard,
  sentenceUsesOnlyHabitNumbers,
  type Call,
  type CardInput,
  type Habit,
  type ReplayReport,
  type Trade,
} from "@alter/core";
import { schema } from "@alter/db";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { evidenceAtArm } from "../card-metrics.js";
import { chainOf } from "../chain.js";
import { HttpError, requireAccount, requireDb, type AppDeps, type HistoryResult } from "../deps.js";
import { BoundedCache } from "../lru.js";
import { plainIssues } from "../compile.js";
import { callerKey, limited, limitOf } from "../rate-limit.js";
import { charterAllowToken, latestCharter, findVault, requirePool, requireVault, setTokenAllowedCall } from "../vaults.js";
import { armCard, assertCanArm, charterBans, tokenOutIs } from "./cards.js";

const { cards } = schema;

const QuerySchema = z.object({
  account: AccountIdSchema,
  /** "1" reads the history again, skipping the one-minute cache. */
  refresh: z.enum(["0", "1"]).default("0"),
});
/** The numbers the owner may change before arming. Everything else comes from the habit. */
const EditSchema = CardConditionsSchema.partial().extend({
  /** A buy habit's card buys after a drop (negative), a sell habit's sells after a rise (positive); checked in /habits/arm. */
  priceChangePct: z.number().finite().optional(),
  /** Buy habits only. */
  sizeAmount: BuyActionSchema.shape.sizeAmount.optional(),
  /** Sell habits only. */
  sellPct: SellActionSchema.shape.sellPct.optional(),
});
/** A token can have a buy habit and a sell habit; `side` says which one. Left out: the buy habit. */
const HabitSideSchema = TradeSideSchema.default("buy");
const ArmBodySchema = z.object({
  token: TokenIdSchema,
  side: HabitSideSchema,
  /** The hash of the habit the owner was looking at. If the history has changed since, arming is refused. */
  evidenceHash: z.string(),
  edit: EditSchema.optional(),
});
const RejectBodySchema = z.object({ token: TokenIdSchema, side: HabitSideSchema });

/** "buy" or "sell" of a stored habit (habits saved before sell habits existed have no side: buy). */
const habitSideOf = (habit: Habit | null | undefined): TradeSide => habit?.side ?? "buy";
/** Stored cards drafted from a habit of this side. */
const fromHabitSide = (side: TradeSide) => sql`coalesce(${cards.habit}->>'side', 'buy') = ${side}`;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const explorerTx = (txId: string) => basescanTx(txId);

/** Most LLM re-wordings kept in memory; the oldest is dropped first. */
export const WORDED_CACHE_MAX = 500;

// History reads cost many RPC calls (event logs and pool syncs); the same account is not re-read within a minute.
const CACHE_MS = 300_000;
const historyCache = new Map<string, { at: number; value: HistoryResult }>();
const inflight = new Map<string, Promise<HistoryResult>>();
export const clearHabitCache = () => historyCache.clear();

export interface FoundHabit {
  habit: Habit;
  /** What the owner did, in one sentence. Built by code; an LLM may only re-word it. */
  sentence: string;
  /** "code" or "llm": who worded `sentence`. */
  wordedBy: "code" | "llm";
  tokenSymbol: string;
  evidenceHash: string;
  /** True when any evidence trade was made by scripts/seed-history.ts. */
  seeded: boolean;
  evidence: (Trade & { url: string; seeded: boolean })[];
  /** Every buy of this token in the period, for the side-by-side with the replay. `evidence` marks the ones behind the habit. */
  buys: (Trade & { url: string; seeded: boolean; evidence: boolean })[];
  /** The draft card and what it would do, as one sentence. */
  draft: CardInput;
  draftSentence: string;
  replay: ReplayReport | null;
  /** The period the replay covers. */
  period: { from: string; to: string };
}

/** Extract habits from a history and attach evidence, a draft card and its replay. Pure apart from `symbolOf`. */
export async function analyse(history: HistoryResult, symbolOf: (tokenId: string) => Promise<string>) {
  const seededIds = new Set(history.seededTxIds ?? []);
  const habits = extractHabits(history.trades, history.pricesByToken);
  const found: FoundHabit[] = [];
  for (const habit of habits) {
    const tokenSymbol = await symbolOf(habit.token);
    const draft = habitToCard(habit);
    const prices = history.pricesByToken[habit.token] ?? [];
    const evidenceIds = new Set(habit.evidenceTxIds);
    // The replay covers the owner's own trading period for this token and side: from one window before
    // the first such trade to two minutes after the last. Price moves outside it are not the owner's history.
    const onSide = (t: Trade) => (habit.side === "sell" ? t.tokenIn === habit.token && t.tokenOut === "ETH" : t.tokenIn === "ETH" && t.tokenOut === habit.token);
    const buyTimes = history.trades.filter(onSide).map((t) => Date.parse(t.ts));
    const period = {
      from: new Date(Math.min(...buyTimes) - draft.conditions.windowMin * 60_000).toISOString(),
      to: new Date(Math.max(...buyTimes) + 120_000).toISOString(),
    };
    const evidence = history.trades
      .filter((t) => evidenceIds.has(t.txId))
      .map((t) => ({ ...t, url: explorerTx(t.txId), seeded: seededIds.has(t.txId) }));
    found.push({
      habit,
      sentence: habitSentence(habit, tokenSymbol),
      wordedBy: "code",
      tokenSymbol,
      evidenceHash: sha256(habitEvidenceHashInput(habit)),
      seeded: evidence.some((t) => t.seeded),
      evidence,
      buys: history.trades
        .filter(onSide)
        .map((t) => ({ ...t, url: explorerTx(t.txId), seeded: seededIds.has(t.txId), evidence: evidenceIds.has(t.txId) })),
      draft,
      draftSentence: renderCard(draft, tokenSymbol),
      replay: prices.length > 1 ? replayCard(draft, prices, history.trades, period) : null,
      period,
    });
  }
  return found;
}

export const habitRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const chain = chainOf(deps);
  const lookUp = deps.tokenSymbol ?? ((tokenId: string) => chain.getToken(tokenId).then((t) => t.symbol));
  // A token's symbol is set by whoever created the token, so only a short plain one is shown; otherwise the ID.
  const symbolOf = (tokenId: string) =>
    lookUp(tokenId)
      .then((s) => safeTokenSymbol(s, tokenId))
      .catch(() => tokenId);

  /** The vault's own trades and pool prices. An account with no vault has no history. */
  async function readHistory(account: string, fresh = false): Promise<HistoryResult> {
    if (!deps.history) throw new HttpError(503, "Reading trade history is not configured on this server.");
    const vault = deps.db ? await findVault(deps.db, account) : null;
    if (!vault) {
      const now = new Date().toISOString();
      return { source: "live", note: `${account} has no Alter vault, so there are no trades to read.`, trades: [], pricesByToken: {}, from: now, to: now, seededTxIds: [] };
    }
    const key = vault.address;
    const hit = historyCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    let value: HistoryResult;
    try {
      // One scan per vault at a time: the page re-asks while a long first scan runs, and each extra scan would only hit the RPC again.
      const running = inflight.get(key) ?? deps.history(vault.address as Address);
      inflight.set(key, running);
      try {
        value = await running;
      } finally {
        if (inflight.get(key) === running) inflight.delete(key);
      }
    } catch (err) {
      app.log.warn(err);
      const why = err instanceof Error ? err.message : String(err);
      throw new HttpError(502, `Could not read the trade history of ${account} on Base Sepolia: ${why}`);
    }
    if (historyCache.size > 50) historyCache.clear();
    historyCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** One LLM call may re-word the sentence. It is kept only if it passes the guard in @alter/core: the same numbers, plain words only. */
  const wordedCache = new BoundedCache<string, string>(WORDED_CACHE_MAX);
  const { max: wordMax, windowMs: wordWindow } = limitOf(deps, "wording");
  const wordingAllowed = app.createRateLimit({ max: wordMax, timeWindow: wordWindow, keyGenerator: callerKey });
  // Only signed-in callers spend LLM calls, within their own budget; everyone else gets the code's sentence.
  async function word(found: FoundHabit, req: FastifyRequest): Promise<FoundHabit> {
    if (!deps.word || !req.account) return found;
    let sentence = wordedCache.get(found.evidenceHash);
    if (sentence === undefined) {
      const budget = await wordingAllowed(req);
      if (!budget.isAllowed && budget.isExceeded) return found;
      try {
        sentence = (await deps.word(found.habit, found.tokenSymbol, found.sentence)).trim();
      } catch (err) {
        app.log.warn(err);
        return found;
      }
      if (!sentence || sentence.length > 400 || !sentenceUsesOnlyHabitNumbers(sentence, found.habit, found.tokenSymbol)) sentence = "";
      wordedCache.set(found.evidenceHash, sentence);
    }
    return sentence ? { ...found, sentence, wordedBy: "llm" } : found;
  }

  /**
   * Habits found in an account's vault history (the trades its vault made on Base Sepolia), each with its
   * evidence trades, a draft card and the replay of that card over the same period.
   * Any account's habits can be read; only the signed-in account's own can be armed.
   */
  app.get("/habits", limited(deps, "habits"), async (req) => {
    const q = QuerySchema.parse(req.query);
    const account = q.account;
    const isOwner = account === req.account;

    const history = await readHistory(account, q.refresh === "1");
    const found = await Promise.all((await analyse(history, symbolOf)).map((f) => word(f, req)));

    // What the owner already decided about each habit (token and side).
    const decided = new Map<string, { id: string; status: string; evidenceHash: string | null; sentence: string }>();
    if (isOwner && deps.db) {
      const rows = await deps.db
        .select()
        .from(cards)
        .where(and(eq(cards.ownerAccountId, account), isNotNull(cards.habit)))
        .orderBy(desc(cards.updatedAt));
      for (const row of rows) {
        const token = row.action.tokenOut;
        const key = `${token}|${habitSideOf(row.habit)}`;
        if (!decided.has(key)) {
          decided.set(key, {
            id: row.id,
            status: row.status,
            evidenceHash: row.evidenceHash,
            sentence: renderCard(row, found.find((f) => f.habit.token === token)?.tokenSymbol),
          });
        }
      }
    }

    return {
      account,
      isOwner,
      /** "live": read from Base Sepolia now. "sample": the labelled sample file. */
      source: history.source,
      label: history.label ?? null,
      note: history.note ?? null,
      period: { from: history.from, to: history.to },
      tradeCount: history.trades.length,
      seededTradeCount: (history.seededTxIds ?? []).length,
      habits: found.map((f) => ({ ...f, card: decided.get(`${f.habit.token}|${habitSideOf(f.habit)}`) ?? null })),
    };
  });

  /** Find the signed-in account's habit for a token and side again, on the server. The client never supplies the habit itself. */
  async function ownerHabit(account: string, token: string, side: TradeSide): Promise<FoundHabit & { history: HistoryResult }> {
    const history = await readHistory(account);
    const found = (await analyse(history, symbolOf)).find((f) => f.habit.token === token && habitSideOf(f.habit) === side);
    if (!found) throw new HttpError(404, `No ${side} habit for that stock in your history.`);
    return { ...found, history };
  }

  async function saveDecision(
    account: string,
    found: FoundHabit & { history: HistoryResult },
    status: "armed" | "rejected" | "pending_allow",
    card: CardInput,
  ) {
    // The backtest is of the card as armed: when the owner edited a number, it is replayed again with that number.
    const prices = found.history.pricesByToken[found.habit.token] ?? [];
    const backtest = prices.length > 1 ? replayCard(card, prices, found.history.trades, found.period) : null;
    const values = {
      ownerAccountId: account,
      sourceText: found.sentence,
      conditions: card.conditions,
      action: card.action,
      status: status === "armed" ? ("draft" as const) : status,
      habit: found.habit,
      evidenceHash: found.evidenceHash,
      seeded: found.seeded,
      evidence: evidenceAtArm(found.evidence, backtest),
      updatedAt: new Date(),
    };
    return requireDb(deps).transaction(async (tx) => {
      // Rejecting a habit stops the armed cards drafted from it; cards the owner wrote for the token keep running.
      // They are paused before the rejection is saved, and the rejection is stamped just after, so it is the
      // habit's newest row and /habits shows the habit as rejected.
      const pausedAt = new Date();
      if (status === "rejected") {
        await tx
          .update(cards)
          .set({ status: "paused", updatedAt: pausedAt })
          .where(
            and(
              eq(cards.ownerAccountId, account),
              eq(cards.status, "armed"),
              isNotNull(cards.habit),
              fromHabitSide(habitSideOf(found.habit)),
              tokenOutIs(found.habit.token),
            ),
          );
      }
      const [row] = await tx
        .insert(cards)
        .values({ ...values, updatedAt: status === "rejected" ? new Date(pausedAt.getTime() + 1) : values.updatedAt })
        .returning();
      if (status === "pending_allow") await assertCanArm(tx, account, card, row!.id);
      if (status !== "armed") return row!;
      // Re-arming a habit swaps its card: the earlier armed card of this habit is paused, other cards keep running.
      const armed = await armCard(tx, row!, { replaceHabit: true });
      await charterAllowToken(tx, account, found.habit.token);
      return armed;
    });
  }

  /**
   * Arm the card drafted from a habit. `edit` carries the numbers the owner changed.
   * When the vault does not allow the token yet, the card waits as pending_allow and
   * `calls` holds the setTokenAllowed the browser must sign (then POST /cards/:id/confirm).
   */
  app.post("/habits/arm", async (req, reply) => {
    const account = requireAccount(deps, req);
    const body = ArmBodySchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, plainIssues(body.error).join(" "));
    const { token, side, edit, evidenceHash } = body.data;
    const db = requireDb(deps);
    const vault = await requireVault(db, account);
    const found = await ownerHabit(account, token, side);
    if (evidenceHash !== found.evidenceHash) {
      throw new HttpError(409, "Your trade history has changed since this habit was shown. Refresh and look at it again before arming.");
    }
    if (charterBans(await latestCharter(db, account), token)) {
      throw new HttpError(409, "Your Charter bans this stock. Take it off the banned list first.");
    }
    const { sizeAmount, sellPct, ...conditions } = edit ?? {};
    const draft = found.draft.action;
    if (conditions.priceChangePct !== undefined && (side === "sell" ? conditions.priceChangePct <= 0 : conditions.priceChangePct >= 0)) {
      throw new HttpError(400, side === "sell" ? "A sell habit's card sells after a rise: the move must be above 0." : "A buy habit's card buys after a drop: the move must be below 0.");
    }
    if (side === "sell" ? sizeAmount !== undefined : sellPct !== undefined) {
      throw new HttpError(400, side === "sell" ? "A sell card sells a share of the holding, not an ETH amount." : "A buy card spends ETH, not a share of the holding.");
    }
    const card: CardInput = {
      sourceText: found.sentence,
      conditions: CardConditionsSchema.parse({ ...found.draft.conditions, ...conditions }),
      action: isSellAction(draft)
        ? { side: "sell", tokenOut: found.habit.token, sellPct: sellPct ?? draft.sellPct }
        : { tokenOut: found.habit.token, sizeAmount: sizeAmount ?? draft.sizeAmount },
    };
    await requirePool(chain, token, found.tokenSymbol);
    const allowed = await chain.isTokenAllowed(vault.address as Address, token as Address);
    const calls: Call[] = allowed ? [] : [setTokenAllowedCall(vault, { tokenId: token, symbol: found.tokenSymbol }, true)];
    const row = await saveDecision(account, found, allowed ? "armed" : "pending_allow", card);
    return reply.status(201).send({ card: { ...row, sentence: renderCard(row, found.tokenSymbol) }, calls });
  });

  /** Turn a habit down. It is stored so the dashboard shows it as rejected. */
  app.post("/habits/reject", async (req, reply) => {
    const account = requireAccount(deps, req);
    const { token, side } = RejectBodySchema.parse(req.body);
    const found = await ownerHabit(account, token, side);
    const row = await saveDecision(account, found, "rejected", found.draft);
    return reply.status(201).send({ card: { id: row.id, status: row.status } });
  });
};
