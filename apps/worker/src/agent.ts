import { randomUUID } from "node:crypto";
import type { Client } from "@hashgraph/sdk";
import {
  createOwnerSwapSchedule,
  deleteSchedule,
  getAccount,
  getPool,
  getScheduleExecution,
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
  safeTokenSymbol,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, asc, desc, eq, gt, gte, isNull, lt, ne } from "drizzle-orm";
import { agentKeyState, type AgentKeyState } from "./agent-key.js";
import { backingOff, refusalBackoff } from "./backoff.js";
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

  // A card refused again and again for the same reason backs off (doubling, at most 30 minutes),
  // so a banned token or a revoked agent key does not cost an intent and an HCS entry every cooldown.
  const recent = await db
    .select({
      verdict: decisions.verdict,
      failedCheck: decisions.failedCheck,
      txId: decisions.txId,
      txStatus: decisions.txStatus,
      createdAt: decisions.createdAt,
    })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .where(and(eq(intents.cardId, card.id), eq(decisions.event, "evaluated")))
    .orderBy(desc(decisions.id))
    .limit(12);
  if (backingOff(refusalBackoff(recent, card.conditions.minMinutesSinceLastTrade, deps.config.maxBackoffMin), now)) return;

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
    tokenSymbol: safeTokenSymbol(pool.token.symbol, tokenId),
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
    deps.log(`traded ${intent.amountIn} HBAR -> ${safeTokenSymbol(pool.token.symbol, tokenId)}: ${acted.tx.txId}`);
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
    // Ties the decision to the trades the card's habit was found in.
    ...(card.evidenceHash ? { evidenceHash: card.evidenceHash } : {}),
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

/** Stored by the API when the owner signed but the mirror node did not yet show the scheduled call's result. */
const SIGNED_NOT_YET_EXECUTED = "SIGNED_NOT_YET_EXECUTED";
/** Start of the note on an ask whose schedule can no longer run. */
const SCHEDULE_GONE_NOTE = "The scheduled transaction can no longer be signed";

/**
 * The ask lives on Hedera, not in this database: the owner can sign the
 * schedule in any wallet. For every ask still marked pending here, read the
 * schedule from the mirror node and, if it has run, record that the owner approved.
 */
async function syncSignedSchedules(deps: AgentDeps): Promise<void> {
  // The owner signed in the dashboard but the result was not visible yet: fill it in before it is logged.
  const unsettled = await deps.db
    .select()
    .from(approvals)
    .where(and(eq(approvals.status, "approved"), eq(approvals.txStatus, SIGNED_NOT_YET_EXECUTED)));
  for (const a of unsettled) {
    if (!a.scheduleId) continue;
    try {
      const run = await getScheduleExecution(a.scheduleId);
      if (!run.executedAt || !run.result) continue;
      await deps.db.update(approvals).set({ txId: run.executedAt, txStatus: run.result }).where(eq(approvals.id, a.id));
    } catch (err) {
      deps.log(`could not read schedule ${a.scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const pending = await deps.db.select().from(approvals).where(eq(approvals.status, "pending"));
  for (const a of pending) {
    if (!a.scheduleId) continue;
    try {
      const run = await getScheduleExecution(a.scheduleId);
      if (run.gone) {
        // Deleted or expired without running: nobody can sign it any more, so the ask is closed.
        const closed = await deps.db
          .update(approvals)
          .set({ status: "rejected", note: `${SCHEDULE_GONE_NOTE} (${run.gone})`, decidedAt: new Date() })
          .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
          .returning({ id: approvals.id });
        if (closed.length) deps.log(`schedule ${a.scheduleId} ${run.gone} without being signed; the ask is closed`);
        continue;
      }
      // Wait until the mirror node shows how the scheduled call ended; never record a guess.
      if (!run.executedAt || !run.result) continue;
      const updated = await deps.db
        .update(approvals)
        .set({ status: "approved", txId: run.executedAt, txStatus: run.result, decidedAt: new Date() })
        .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
        .returning({ id: approvals.id });
      if (updated.length) deps.log(`schedule ${a.scheduleId} was signed on Hedera outside the dashboard: ${run.result}`);
    } catch (err) {
      deps.log(`could not read schedule ${a.scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * Write the owner's answers to asks into the log: one HCS entry and one new
 * `decisions` row each. The verdict stays "ask"; `event` says what the owner did.
 */
async function logOwnerAnswers(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const rows = await db
    .select({ approval: approvals, intent: intents, evidenceHash: cards.evidenceHash })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(isNull(approvals.loggedAt), ne(approvals.status, "pending")))
    .orderBy(asc(approvals.createdAt));

  for (const { approval, intent, evidenceHash } of rows) {
    // An approval is logged only once its signing has finished and has a result.
    if (approval.status === "approved" && (approval.txStatus === null || approval.txStatus === SIGNED_NOT_YET_EXECUTED)) continue;
    const [asked] = await db
      .select()
      .from(decisions)
      .where(and(eq(decisions.intentId, intent.id), eq(decisions.event, "evaluated")))
      .limit(1);
    if (!asked) continue;

    const approved = approval.status === "approved";
    const gone = !approved && (approval.note ?? "").startsWith(SCHEDULE_GONE_NOTE);
    if (!approved && approval.scheduleId && !gone) {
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
      ...(evidenceHash ? { evidenceHash } : {}),
      event: approved ? "approved" : "rejected",
      ts: now.toISOString(),
    });
    const how = approval.scheduleId
      ? "by signing the transaction the agent had scheduled"
      : "and the backend sent the trade with the owner's key (demo shortcut)";
    const explanation = approved
      ? approval.txStatus === "SUCCESS"
        ? `The owner approved this above-limit trade ${how}. Result: SUCCESS.`
        : `The owner signed this above-limit trade ${how}, but the trade failed on-chain and nothing was bought. Result: ${approval.txStatus}.`
      : gone
        ? `${approval.note}. The owner did not sign it. Nothing was traded.`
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
    if (approval.status === "rejected" && !gone) await maybePropose(deps, intent.cardId);
  }
}

/**
 * Feedback: after two rejected asks for the same card (counted since the card or its last
 * suggestion last changed), suggest one rule change. A fixed rule in @alter/core decides what
 * to suggest; it is only a proposal. The owner accepts it and confirms the changed card, or not.
 */
async function maybePropose(deps: AgentDeps, cardId: string): Promise<void> {
  const { db } = deps;
  const [card] = await db.select().from(cards).where(eq(cards.id, cardId));
  const [charterRow] = await db.select().from(charters).orderBy(desc(charters.version)).limit(1);
  if (!card || !charterRow || card.status === "rejected") return;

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

/** Write each change the owner accepted and confirmed to HCS as a diff. */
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

/** This worker's EVM alias, read once from the mirror node (null while it could not be read). */
let ownEvmAddress: { accountId: string; address: string | null } | null = null;
async function ownAlias(deps: AgentDeps): Promise<string | null> {
  if (ownEvmAddress?.accountId === deps.config.agentId) return ownEvmAddress.address;
  try {
    const account = await getAccount(deps.config.agentId);
    ownEvmAddress = { accountId: deps.config.agentId, address: account.evm_address ?? null };
    return ownEvmAddress.address;
  } catch {
    return null; // tried again next tick
  }
}
/** The last key state logged, so a change is logged once and not every tick. */
let loggedKeyState: AgentKeyState["state"] | null = null;

/** One pass of the agent loop. */
export async function tick(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const now = new Date();

  await announceCharters(deps);
  await syncSignedSchedules(deps);
  await logOwnerAnswers(deps);
  await logCardUpdates(deps);

  const armed = await db.select().from(cards).where(eq(cards.status, "armed")).orderBy(asc(cards.createdAt));
  const pools = await recordPrices(deps, armed, now);
  const wallet = await readWallet(deps.config.wallet);
  const [charterRow] = await db.select().from(charters).orderBy(desc(charters.version)).limit(1);

  // The revoked-agent check: if the owner revoked the agent's key (setAgent(0)) or handed it to
  // another account, evaluate no card. Nothing is sent, so no reverted swap, intent or HCS entry.
  const key = agentKeyState(wallet.agent, { accountId: deps.config.agentId, evmAddress: await ownAlias(deps) });
  if (key.state !== loggedKeyState) {
    if (key.state !== "ours" || loggedKeyState !== null) deps.log(key.state === "ours" ? "the vault's agent key is this worker's again: evaluating cards" : key.message);
    loggedKeyState = key.state;
  }
  const keyStopped = key.state === "revoked" || key.state === "other";

  let lastError: string | null = null;
  if (charterRow && !keyStopped) {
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
    agentKey: key.state === "ours" ? { state: key.state } : { state: key.state, message: key.message },
    prices: Object.fromEntries([...pools].map(([id, p]) => [id, { symbol: safeTokenSymbol(p.token.symbol, id), priceHbar: p.priceHbar }])),
    lastError,
  };
  await db
    .insert(workerStatus)
    .values({ id: 1, lastTickAt: now, detail })
    .onConflictDoUpdate({ target: workerStatus.id, set: { lastTickAt: now, detail } });
}
