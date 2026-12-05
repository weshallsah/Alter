import { createHash } from "node:crypto";
import { demoMode, getToken, hashscanTx, networkName } from "@alter/chain";
import {
  CardConditionsSchema,
  NetworkSchema,
  safeTokenSymbol,
  extractHabits,
  habitEvidenceHashInput,
  habitSentence,
  habitToCard,
  renderCard,
  replayCard,
  sentenceUsesOnlyHabitNumbers,
  type CardInput,
  type Habit,
  type Network,
  type ReplayReport,
  type Trade,
} from "@alter/core";
import { schema } from "@alter/db";
import { desc, eq, isNotNull } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { pauseOtherArmedCards } from "../card-arming.js";
import { evidenceAtArm } from "../card-metrics.js";
import { HABIT_DEFAULTS, readHabitSettings, type HabitSettings } from "../config.js";
import { HttpError, requireDb, type AppDeps, type HistoryResult } from "../deps.js";

const { cards } = schema;

const AccountIdSchema = z.string().regex(/^0\.0\.\d+$/, "expected a Hedera account ID like 0.0.1234");
const QuerySchema = z.object({
  account: AccountIdSchema.optional(),
  network: NetworkSchema.default(() => ownNetwork()),
  /** "1" reads the history again, skipping the one-minute cache. */
  refresh: z.enum(["0", "1"]).default("0"),
});
/** The numbers the owner may change before arming. Everything else comes from the habit. */
const EditSchema = CardConditionsSchema.partial().extend({
  /** A habit card buys after a drop, so the trigger stays negative. */
  priceChangePct: z.number().finite().negative().optional(),
  sizeAmount: z.number().positive().finite().optional(),
});
const ArmBodySchema = z.object({
  token: z.string(),
  /** The hash of the habit the owner was looking at. If the history has changed since, arming is refused. */
  evidenceHash: z.string(),
  edit: EditSchema.optional(),
});
const RejectBodySchema = z.object({ token: z.string() });

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const eqId = (id: string) => eq(cards.id, id);
const explorerTx = (network: Network, txId: string) => hashscanTx(txId, network);
/** The network the owner's vault lives on (HEDERA_NETWORK); habits can be armed only there. */
const ownNetwork = (): Network => {
  const parsed = NetworkSchema.safeParse(networkName());
  return parsed.success ? parsed.data : "testnet";
};

/**
 * Seeded demo trades (made by scripts/seed-history.ts) and the saved sample are shown only
 * in demo mode. Outside it they are dropped before any habit is looked for.
 */
export function historyForMode(history: HistoryResult, demo: boolean): HistoryResult {
  if (demo) return history;
  if (history.source === "sample") throw new HttpError(503, "The saved sample history is shown only in demo mode (ALTER_DEMO=1).");
  const seeded = new Set(history.seededTxIds ?? []);
  if (seeded.size === 0) return history;
  const trades = history.trades.filter((t) => !seeded.has(t.txId));
  return { ...history, trades, seededTxIds: [], hiddenSeededCount: history.trades.length - trades.length };
}

// History reads cost many mirror-node calls; the same account is not re-read within a minute.
const CACHE_MS = 60_000;
const historyCache = new Map<string, { at: number; value: HistoryResult }>();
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
export async function analyse(
  history: HistoryResult,
  network: Network,
  symbolOf: (tokenId: string) => Promise<string>,
  settings: HabitSettings = HABIT_DEFAULTS,
) {
  const seededIds = new Set(history.seededTxIds ?? []);
  const habits = extractHabits(history.trades, history.pricesByToken, {
    windowsMin: settings.windowsMin,
    minDipPct: settings.minDipPct,
    minTrades: settings.minTrades,
  });
  const found: FoundHabit[] = [];
  for (const habit of habits) {
    const tokenSymbol = await symbolOf(habit.token);
    const draft = habitToCard(habit, { maxExposurePct: settings.maxExposurePct });
    const prices = history.pricesByToken[habit.token] ?? [];
    const evidenceIds = new Set(habit.evidenceTxIds);
    // The replay covers the owner's own trading period for this token: from one window before
    // the first buy to two minutes after the last. Price moves outside it are not the owner's history.
    const buyTimes = history.trades.filter((t) => t.tokenIn === "HBAR" && t.tokenOut === habit.token).map((t) => Date.parse(t.ts));
    const period = {
      from: new Date(Math.min(...buyTimes) - draft.conditions.windowMin * 60_000).toISOString(),
      to: new Date(Math.max(...buyTimes) + 120_000).toISOString(),
    };
    const evidence = history.trades
      .filter((t) => evidenceIds.has(t.txId))
      .map((t) => ({ ...t, url: explorerTx(network, t.txId), seeded: seededIds.has(t.txId) }));
    found.push({
      habit,
      sentence: habitSentence(habit, tokenSymbol),
      wordedBy: "code",
      tokenSymbol,
      evidenceHash: sha256(habitEvidenceHashInput(habit)),
      seeded: evidence.some((t) => t.seeded),
      evidence,
      buys: history.trades
        .filter((t) => t.tokenIn === "HBAR" && t.tokenOut === habit.token)
        .map((t) => ({ ...t, url: explorerTx(network, t.txId), seeded: seededIds.has(t.txId), evidence: evidenceIds.has(t.txId) })),
      draft,
      draftSentence: renderCard(draft, tokenSymbol),
      replay: prices.length > 1 ? replayCard(draft, prices, history.trades, period) : null,
      period,
    });
  }
  return found;
}

export const habitRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  const ownerId = () => process.env.OWNER_ACCOUNT_ID;
  const settings = () => readHabitSettings();
  const lookUp =
    deps.tokenSymbol ??
    ((tokenId: string, network: Network) =>
      (network === ownNetwork() ? getToken(tokenId) : getToken(tokenId, network)).then((t) => t.symbol));
  // A token's symbol is set by whoever created the token, so only a short plain one is shown; otherwise the ID.
  const symbolOf = (network: Network) => (tokenId: string) =>
    lookUp(tokenId, network)
      .then((s) => safeTokenSymbol(s, tokenId))
      .catch(() => tokenId);

  async function readHistory(account: string, network: Network, fresh = false): Promise<HistoryResult> {
    if (!deps.history) throw new HttpError(503, "Reading trade history is not configured on this server.");
    const key = `${network}:${account}`;
    const hit = historyCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return historyForMode(hit.value, demoMode());
    let value: HistoryResult;
    try {
      value = await deps.history(account, network);
    } catch (err) {
      app.log.warn(err);
      const why = err instanceof Error ? err.message : String(err);
      throw new HttpError(502, `Could not read the trade history of ${account} on ${network}: ${why}`);
    }
    if (historyCache.size > 50) historyCache.clear();
    historyCache.set(key, { at: Date.now(), value });
    return historyForMode(value, demoMode());
  }

  /** One LLM call may re-word the sentence. It is kept only if it passes the guard in @alter/core: the same numbers, plain words only. */
  const wordedCache = new Map<string, string>();
  async function word(found: FoundHabit): Promise<FoundHabit> {
    if (!deps.word) return found;
    let sentence = wordedCache.get(found.evidenceHash);
    if (sentence === undefined) {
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
   * Habits found in an account's SaucerSwap history, each with its evidence
   * trades, a draft card and the replay of that card over the same period.
   * Any account on testnet or mainnet can be read; only the owner's own habits,
   * on the configured network, can be armed.
   */
  app.get("/habits", async (req) => {
    const q = QuerySchema.parse(req.query);
    const account = q.account ?? ownerId();
    if (!account) throw new HttpError(400, "Give an account ID, or set OWNER_ACCOUNT_ID in .env.");
    const isOwner = q.network === ownNetwork() && account === ownerId();

    const history = await readHistory(account, q.network, q.refresh === "1");
    const found = await Promise.all((await analyse(history, q.network, symbolOf(q.network), settings())).map(word));

    // What the owner already decided about each token's habit.
    const decided = new Map<string, { id: string; status: string; evidenceHash: string | null; sentence: string }>();
    if (isOwner && deps.db) {
      const rows = await deps.db.select().from(cards).where(isNotNull(cards.habit)).orderBy(desc(cards.updatedAt));
      for (const row of rows) {
        const token = row.action.tokenOut;
        if (!decided.has(token)) {
          decided.set(token, {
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
      network: q.network,
      isOwner,
      /** "live": read from the mirror node now. "sample": the labelled sample file. */
      source: history.source,
      label: history.label ?? null,
      note: history.note ?? null,
      period: { from: history.from, to: history.to },
      tradeCount: history.trades.length,
      seededTradeCount: (history.seededTxIds ?? []).length,
      demo: demoMode(),
      hiddenSeededCount: history.hiddenSeededCount ?? 0,
      minTrades: settings().minTrades,
      habits: found.map((f) => ({ ...f, card: decided.get(f.habit.token) ?? null })),
    };
  });

  /** Find the owner's habit for a token again, on the server. The client never supplies the habit itself. */
  async function ownerHabit(token: string): Promise<FoundHabit & { history: HistoryResult }> {
    const account = ownerId();
    if (!account) throw new HttpError(503, "OWNER_ACCOUNT_ID is not set in .env.");
    const network = ownNetwork();
    const history = await readHistory(account, network);
    const found = (await analyse(history, network, symbolOf(network), settings())).find((f) => f.habit.token === token);
    if (!found) throw new HttpError(404, "No habit for that token in the owner's history.");
    return { ...found, history };
  }

  async function saveDecision(found: FoundHabit & { history: HistoryResult }, status: "armed" | "rejected", card: CardInput) {
    const db = requireDb(deps);
    // The backtest is of the card as armed: when the owner edited a number, it is replayed again with that number.
    const prices = found.history.pricesByToken[found.habit.token] ?? [];
    const backtest = prices.length > 1 ? replayCard(card, prices, found.history.trades, found.period) : null;
    const values = {
      sourceText: found.sentence,
      conditions: card.conditions,
      action: card.action,
      status,
      habit: found.habit,
      evidenceHash: found.evidenceHash,
      seeded: found.seeded,
      evidence: evidenceAtArm(found.evidence, backtest),
      updatedAt: new Date(),
    };
    return db.transaction(async (tx) => {
      if (status === "armed") {
        // One armed card per token, whatever made it: the shared rule also pauses an armed chat-taught card.
        await pauseOtherArmedCards(tx, found.habit.token);
      } else {
        // Rejecting a habit stops its own earlier card, and nothing else.
        const earlier = (await tx.select().from(cards).where(isNotNull(cards.habit))).filter(
          (c) => c.action.tokenOut === found.habit.token && c.status === "armed",
        );
        for (const c of earlier) {
          await tx.update(cards).set({ status: "paused", updatedAt: new Date() }).where(eqId(c.id));
        }
      }
      const [row] = await tx.insert(cards).values(values).returning();
      return row!;
    });
  }

  /** Arm the card drafted from a habit. `edit` carries the numbers the owner changed. */
  app.post("/habits/arm", async (req, reply) => {
    const { token, edit, evidenceHash } = ArmBodySchema.parse(req.body);
    const found = await ownerHabit(token);
    if (evidenceHash !== found.evidenceHash) {
      throw new HttpError(409, "Your trade history has changed since this habit was shown. Refresh and look at it again before arming.");
    }
    const { sizeAmount, ...conditions } = edit ?? {};
    const card: CardInput = {
      sourceText: found.sentence,
      conditions: CardConditionsSchema.parse({ ...found.draft.conditions, ...conditions }),
      action: { tokenOut: found.habit.token, sizeAmount: sizeAmount ?? found.draft.action.sizeAmount },
    };
    const row = await saveDecision(found, "armed", card);
    return reply.status(201).send({ card: { ...row, sentence: renderCard(row, found.tokenSymbol) } });
  });

  /** Turn a habit down. It is stored so the dashboard shows it as rejected. */
  app.post("/habits/reject", async (req, reply) => {
    const { token } = RejectBodySchema.parse(req.body);
    const found = await ownerHabit(token);
    const row = await saveDecision(found, "rejected", found.draft);
    return reply.status(201).send({ card: { id: row.id, status: row.status } });
  });
};
