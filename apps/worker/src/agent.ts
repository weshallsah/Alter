import { randomUUID } from "node:crypto";
import type { Client } from "@hashgraph/sdk";
import {
  createOwnerSwapSchedule,
  deleteSchedule,
  getPool,
  quoteHbarToToken,
  readWallet,
  sendWalletTx,
  type PoolState,
  type TxOutcome,
  type WalletState,
} from "@alter/chain";
import {
  evaluate,
  intentHashInput,
  matchCard,
  proposeChange,
  type AgentState,
  type Card,
  type Charter,
  type Decision,
  type HcsDecisionMessage,
  type HcsMessage,
  type Intent,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, asc, desc, eq, gt, gte, isNull, lt, ne } from "drizzle-orm";
import type { WorkerConfig } from "./config.js";
import { sha256, submitHcsMessage } from "./hcs.js";
import { buildIntent, expectedSlippageBps, exposurePct, fromTinybar, minOutFor, spotOut, toTinybar } from "./intent.js";

const { approvals, cards, charters, decisions, intents, pricePoints, proposals, workerStatus } = schema;

const PRICE_HISTORY_HOURS = 26;

export interface AgentDeps {
  db: Db;
  client: Client;
  config: WorkerConfig;
  log: (message: string) => void;
}

type CharterRow = typeof charters.$inferSelect;
type CardRow = typeof cards.$inferSelect;

export const charterFromRow = (row: CharterRow): Charter => ({
  allowedTokens: row.allowedTokens,
  bannedTokens: row.bannedTokens,
  maxTradeAmount: row.maxTradeAmount,
  dailyCapAmount: row.dailyCapAmount,
  maxSlippageBps: row.maxSlippageBps,
  statement: row.statement,
  hash: row.hash,
  version: row.version,
});

/** Write an entry to HCS. A failed write is logged and returned as null: the decision is still stored. */
async function logToHcs(deps: AgentDeps, message: HcsMessage): Promise<number | null> {
  try {
    return await submitHcsMessage(deps.client, deps.config.topicId, message);
  } catch (err) {
    deps.log(`HCS write failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Each Charter version is announced on the topic before any decision made under it. */
async function announceCharters(deps: AgentDeps): Promise<void> {
  const pending = await deps.db.select().from(charters).where(isNull(charters.hcsSequence)).orderBy(asc(charters.version));
  for (const row of pending) {
    const seq = await logToHcs(deps, {
      v: 1,
      type: "charter",
      agent: deps.config.agentId,
      charterHash: row.hash,
      version: row.version,
      ts: new Date().toISOString(),
    });
    if (seq === null) return; // keep the order: retry this version next tick
    await deps.db.update(charters).set({ hcsSequence: seq }).where(eq(charters.id, row.id));
    deps.log(`charter v${row.version} written to HCS as #${seq}`);
  }
}

/** Read the pool of every token an armed card watches and store one price point each. */
async function recordPrices(deps: AgentDeps, armed: CardRow[], now: Date): Promise<Map<string, PoolState>> {
  const pools = new Map<string, PoolState>();
  for (const tokenId of new Set(armed.map((c) => c.action.tokenOut))) {
    try {
      const pool = await getPool(tokenId);
      pools.set(tokenId, pool);
      await deps.db.insert(pricePoints).values({
        tokenId,
        price: pool.priceHbar,
        reserveHbar: pool.reserveHbar.toString(),
        reserveToken: pool.reserveToken.toString(),
        at: now,
      });
    } catch (err) {
      deps.log(`price read failed for ${tokenId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  await deps.db.delete(pricePoints).where(lt(pricePoints.at, new Date(now.getTime() - PRICE_HISTORY_HOURS * 3_600_000)));
  return pools;
}

interface Acted {
  tx?: TxOutcome;
  scheduleId?: string | null;
}

/**
 * allow: trade through the wallet contract.
 * ask: propose the trade as a scheduled ownerSwap that only the owner's signature can release.
 * refuse: do nothing.
 */
async function act(deps: AgentDeps, decision: Decision, intent: Intent, pool: PoolState, minOut: bigint): Promise<Acted> {
  if (decision.verdict === "ask") {
    if (!deps.config.ownerId) return { scheduleId: null };
    try {
      const { scheduleId } = await createOwnerSwapSchedule(deps.client, {
        wallet: deps.config.wallet,
        ownerId: deps.config.ownerId,
        tokenOut: pool.token.address,
        amountInTinybar: toTinybar(intent.amountIn),
        minAmountOut: minOut,
        memo: `alter ask ${intent.id}`,
      });
      deps.log(`asked the owner: schedule ${scheduleId}`);
      return { scheduleId };
    } catch (err) {
      // Without a schedule the owner can still approve; the API then sends ownerSwap directly.
      deps.log(`could not create the schedule: ${err instanceof Error ? err.message : String(err)}`);
      return { scheduleId: null };
    }
  }
  if (decision.verdict !== "allow") return {};
  const tx = await sendWalletTx(deps.client, deps.config.wallet, "swap", [
    pool.token.address,
    toTinybar(intent.amountIn),
    minOut,
  ]);
  return { tx };
}

async function runCard(
  deps: AgentDeps,
  card: CardRow,
  charter: Charter,
  pool: PoolState,
  wallet: WalletState,
  state: AgentState,
  now: Date,
): Promise<void> {
  const { db } = deps;
  const tokenId = card.action.tokenOut;

  // A card with an ask still waiting for the owner stays quiet.
  const waiting = await db
    .select({ id: approvals.id })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .where(and(eq(intents.cardId, card.id), eq(approvals.status, "pending")))
    .limit(1);
  if (waiting.length > 0) return;

  const windowStart = new Date(now.getTime() - card.conditions.windowMin * 60_000);
  const history = await db
    .select({ at: pricePoints.at, price: pricePoints.price })
    .from(pricePoints)
    .where(and(eq(pricePoints.tokenId, tokenId), gte(pricePoints.at, windowStart)))
    .orderBy(asc(pricePoints.at));
  const [last] = await db
    .select({ createdAt: intents.createdAt })
    .from(intents)
    .where(eq(intents.cardId, card.id))
    .orderBy(desc(intents.createdAt))
    .limit(1);

  const held = wallet.tokens.find((t) => t.tokenId === tokenId)?.balance ?? 0n;
  const market = { now: now.toISOString(), prices: history.map((p) => ({ at: p.at.toISOString(), price: p.price })) };
  const cardState = {
    lastTradeAt: last ? last.createdAt.toISOString() : null,
    exposurePct: exposurePct(wallet.balance, held, pool.priceHbar, pool.token.decimals),
  };
  const coreCard: Card = { id: card.id, sourceText: card.sourceText, conditions: card.conditions, action: card.action, status: card.status };
  if (!matchCard(coreCard, market, cardState)) return;

  // The card matched: build the intent from a live quote, then let the pure policy engine decide.
  const spot = spotOut(card.action.sizeAmount, pool.priceHbar, pool.token.decimals);
  const quoted = await quoteHbarToToken(toTinybar(card.action.sizeAmount), pool.token.address);
  const intent = buildIntent({
    id: randomUUID(),
    card: coreCard,
    tokenSymbol: pool.token.symbol,
    market,
    agent: cardState,
    slippageBps: expectedSlippageBps(spot, quoted),
  });
  const decision = evaluate(intent, charter, state);
  const minOut = minOutFor(spot, charter.maxSlippageBps);
  deps.log(`card ${card.id.slice(0, 8)} matched -> ${decision.verdict}${decision.failedCheck ? ` (${decision.failedCheck})` : ""}`);

  let acted: Acted = {};
  let explanation = decision.explanation;
  try {
    acted = await act(deps, decision, intent, pool, minOut);
  } catch (err) {
    explanation += ` The trade could not be sent: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (acted.tx?.ok) {
    state.spentTodayAmount += intent.amountIn;
    deps.log(`traded ${intent.amountIn} HBAR -> ${pool.token.symbol}: ${acted.tx.txId}`);
  } else if (acted.tx) {
    explanation += ` The wallet contract rejected the trade on-chain: ${acted.tx.revert ?? acted.tx.status}.`;
  }

  const intentHash = sha256(intentHashInput(intent));
  const message: HcsDecisionMessage = {
    v: 1,
    type: "decision",
    agent: deps.config.agentId,
    intentHash,
    cardId: card.id,
    verdict: decision.verdict,
    failedCheck: decision.failedCheck ?? null,
    charterHash: decision.charterHash,
    txId: acted.tx?.txId ?? null,
    ts: now.toISOString(),
  };
  const hcsSequence = await logToHcs(deps, message);

  await db.transaction(async (tx) => {
    await tx.insert(intents).values({
      id: intent.id,
      cardId: card.id,
      tokenIn: intent.tokenIn,
      tokenOut: intent.tokenOut,
      tokenOutSymbol: intent.tokenOutSymbol ?? null,
      amountIn: intent.amountIn,
      expectedSlippageBps: intent.expectedSlippageBps,
      hash: intentHash,
      reason: intent.reason,
      createdAt: now,
    });
    await tx.insert(decisions).values({
      intentId: intent.id,
      event: "evaluated",
      verdict: decision.verdict,
      checks: decision.checks,
      failedCheck: decision.failedCheck ?? null,
      charterHash: decision.charterHash,
      explanation,
      txId: acted.tx?.txId ?? null,
      txStatus: acted.tx?.status ?? null,
      hcsSequence,
      createdAt: now,
    });
    if (decision.verdict === "ask") {
      await tx.insert(approvals).values({
        intentId: intent.id,
        scheduleId: acted.scheduleId ?? null,
        minAmountOut: minOut.toString(),
      });
    }
  });
}

/**
 * Write the owner's answers to asks into the log: one HCS entry and one new
 * `decisions` row each. The verdict stays "ask"; `event` says what the owner did.
 */
async function logOwnerAnswers(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const rows = await db
    .select({ approval: approvals, intent: intents })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .where(and(isNull(approvals.loggedAt), ne(approvals.status, "pending")))
    .orderBy(asc(approvals.createdAt));

  for (const { approval, intent } of rows) {
    // An approval is logged only once its signing has finished and has a result.
    if (approval.status === "approved" && approval.txStatus === null) continue;
    const [asked] = await db
      .select()
      .from(decisions)
      .where(and(eq(decisions.intentId, intent.id), eq(decisions.event, "evaluated")))
      .limit(1);
    if (!asked) continue;

    const approved = approval.status === "approved";
    if (!approved && approval.scheduleId) {
      // Withdraw the proposal so it can never be signed later.
      await deleteSchedule(deps.client, approval.scheduleId).catch((err) =>
        deps.log(`could not delete schedule ${approval.scheduleId}: ${err instanceof Error ? err.message : String(err)}`),
      );
    }

    const now = new Date();
    const hcsSequence = await logToHcs(deps, {
      v: 1,
      type: "decision",
      agent: deps.config.agentId,
      intentHash: intent.hash,
      cardId: intent.cardId,
      verdict: "ask",
      failedCheck: "per_trade_limit",
      charterHash: asked.charterHash,
      txId: approval.txId,
      event: approved ? "approved" : "rejected",
      ts: now.toISOString(),
    });
    const how = approval.scheduleId
      ? "by signing the transaction the agent had scheduled"
      : "and the backend sent the trade with the owner's key (demo shortcut)";
    const explanation = approved
      ? `The owner approved this above-limit trade ${how}. Result: ${approval.txStatus}.`
      : `The owner rejected this above-limit trade. Nothing was traded.${approval.note ? ` Note: ${approval.note}` : ""}`;

    await db.transaction(async (tx) => {
      await tx.insert(decisions).values({
        intentId: intent.id,
        event: approved ? "approved" : "rejected",
        verdict: "ask",
        checks: asked.checks,
        failedCheck: asked.failedCheck,
        charterHash: asked.charterHash,
        explanation,
        txId: approval.txId,
        txStatus: approval.txStatus,
        hcsSequence,
        createdAt: now,
      });
      await tx.update(approvals).set({ loggedAt: now }).where(eq(approvals.id, approval.id));
    });
    deps.log(`owner ${approval.status} ask ${approval.id.slice(0, 8)}; logged to HCS as #${hcsSequence ?? "?"}`);
    if (!approved) await maybePropose(deps, intent.cardId);
  }
}

/**
 * Feedback: after two rejected asks for the same card (counted since the card
 * or its last suggestion last changed), suggest one rule change. A fixed rule
 * in @alter/core decides what to suggest; the owner decides whether it happens.
 */
async function maybePropose(deps: AgentDeps, cardId: string): Promise<void> {
  const { db } = deps;
  const [card] = await db.select().from(cards).where(eq(cards.id, cardId));
  const [charterRow] = await db.select().from(charters).orderBy(desc(charters.version)).limit(1);
  if (!card || !charterRow) return;

  const [lastProposal] = await db.select().from(proposals).where(eq(proposals.cardId, cardId)).orderBy(desc(proposals.createdAt)).limit(1);
  if (lastProposal?.status === "pending") return;
  const since = new Date(Math.max(card.updatedAt.getTime(), lastProposal?.decidedAt?.getTime() ?? 0));

  const rejected = await db
    .select({ id: approvals.id })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .where(and(eq(intents.cardId, cardId), eq(approvals.status, "rejected"), gt(approvals.decidedAt, since)));
  const change = proposeChange(card, charterRow, rejected.length);
  if (!change) return;

  await db.insert(proposals).values({ cardId, change: { field: change.field, from: change.from, to: change.to }, reason: change.reason });
  deps.log(`suggested a change to card ${cardId.slice(0, 8)}: ${change.field} ${change.from} -> ${change.to}`);
}

/** Write each change the owner confirmed to HCS as a diff. */
async function logCardUpdates(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const accepted = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.status, "accepted"), isNull(proposals.loggedAt)))
    .orderBy(asc(proposals.createdAt));
  for (const p of accepted) {
    const now = new Date();
    const seq = await logToHcs(deps, {
      v: 1,
      type: "card_update",
      agent: deps.config.agentId,
      cardId: p.cardId,
      diff: { [p.change.field]: [p.change.from, p.change.to] },
      ts: now.toISOString(),
    });
    if (seq === null) return; // retry next tick
    await db.update(proposals).set({ hcsSequence: seq, loggedAt: now }).where(eq(proposals.id, p.id));
    deps.log(`card ${p.cardId.slice(0, 8)} update written to HCS as #${seq}`);
  }
}

/** One pass of the agent loop. */
export async function tick(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const now = new Date();

  await announceCharters(deps);
  await logOwnerAnswers(deps);
  await logCardUpdates(deps);

  const armed = await db.select().from(cards).where(eq(cards.status, "armed")).orderBy(asc(cards.createdAt));
  const pools = await recordPrices(deps, armed, now);
  const wallet = await readWallet(deps.config.wallet);
  const [charterRow] = await db.select().from(charters).orderBy(desc(charters.version)).limit(1);

  let lastError: string | null = null;
  if (charterRow) {
    const charter = charterFromRow(charterRow);
    // One state for the whole tick, so two cards firing together share the daily cap.
    const state: AgentState = { paused: wallet.paused, spentTodayAmount: fromTinybar(wallet.spentToday) };
    for (const card of armed) {
      const pool = pools.get(card.action.tokenOut);
      if (!pool) continue;
      try {
        await runCard(deps, card, charter, pool, wallet, state, now);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        deps.log(`card ${card.id.slice(0, 8)} failed: ${lastError}`);
      }
    }
  }

  const detail = {
    configured: true,
    armedCards: armed.length,
    hasCharter: Boolean(charterRow),
    prices: Object.fromEntries([...pools].map(([id, p]) => [id, { symbol: p.token.symbol, priceHbar: p.priceHbar }])),
    lastError,
  };
  await db
    .insert(workerStatus)
    .values({ id: 1, lastTickAt: now, detail })
    .onConflictDoUpdate({ target: workerStatus.id, set: { lastTickAt: now, detail } });
}
