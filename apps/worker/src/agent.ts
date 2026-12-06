import { randomUUID } from "node:crypto";
import type { Client } from "@hashgraph/sdk";
import {
  createOwnerSwapSchedule,
  deleteSchedule,
  findTransactionByMemo,
  getPool,
  getScheduleExecution,
  getTransactionResult,
  quoteHbarToToken,
  quoteTokenToHbar,
  readWallet,
  SELLING_VAULT_VERSION,
  sendWalletTx,
  TX_STATUS_UNKNOWN,
  vaultVersion,
  type Address,
  type PoolState,
  type TxOutcome,
  type WalletState,
} from "@alter/chain";
import {
  AGENT_FEE_HBAR,
  CARD_MIN_SIZE_HBAR,
  checkCard,
  errorCategory,
  priceChangePct,
  evaluate,
  HcsMessageSchema,
  intentHashInput,
  matchCard,
  OWNER_SELL_MAX_GAS,
  SCHEDULE_LIFE_MS,
  SIGNED_NOT_YET_EXECUTED,
  type AgentEventDetail,
  type AgentState,
  type Card,
  type CardAgentState,
  type CardEvalOutcome,
  type MarketState,
  type Charter,
  type CheckName,
  type Decision,
  type HcsDecisionMessage,
  type HcsMessage,
  type Intent,
  safeTokenSymbol,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { backingOff, inTradeGap, refusalBackoff, TRADED_STATUSES } from "./backoff.js";
import { runOrders } from "./orders.js";
import { revertWords } from "./revert-words.js";
import { DEFAULT_MAX_GAS_HBAR_PER_OWNER_DAY, type WorkerConfig } from "./config.js";
import { encodeHcsMessage, sha256, submitHcsMessage } from "./hcs.js";
import { buildIntent, expectedSlippageBps, exposurePct, fromTinybar, minOutFor, sellUnits, spotHbarOut, spotOut, toTinybar } from "./intent.js";
import type { TickSummary } from "./ticks.js";
import { pruneEvents, since, Trace, type TraceEvent } from "./trace.js";

export { AGENT_FEE_HBAR };

const { approvals, cards, charters, decisions, intents, pricePoints, vaults, workerStatus } = schema;

const PRICE_HISTORY_HOURS = 26;

/** Everything the worker does on Hedera and the mirror node. Tests swap these out; the database stays real. */
export interface ChainOps {
  readWallet: (wallet: Address) => Promise<WalletState>;
  getPool: (tokenId: string) => Promise<PoolState>;
  quoteHbarToToken: (amountInTinybar: bigint, tokenAddress: Address) => Promise<bigint>;
  quoteTokenToHbar: (amountIn: bigint, tokenAddress: Address) => Promise<bigint>;
  swap: (client: Client, wallet: Address, args: [Address, bigint, bigint], memo?: string) => Promise<TxOutcome>;
  /** sell(token, token units, least tinybars back) on a version 2 vault. */
  sell: (client: Client, wallet: Address, args: [Address, bigint, bigint], memo?: string) => Promise<TxOutcome>;
  vaultVersion: (wallet: Address) => Promise<number>;
  createOwnerSwapSchedule: typeof createOwnerSwapSchedule;
  getScheduleExecution: typeof getScheduleExecution;
  deleteSchedule: typeof deleteSchedule;
  submitHcs: (client: Client, topicId: string, message: HcsMessage) => Promise<number>;
  getTransactionResult: typeof getTransactionResult;
  findTransactionByMemo: typeof findTransactionByMemo;
}

export const hederaOps: ChainOps = {
  readWallet,
  getPool,
  quoteHbarToToken,
  quoteTokenToHbar,
  swap: (client, wallet, args, memo) => sendWalletTx(client, wallet, "swap", args, { memo }),
  // A sell goes through HTS several times and needs about 1.7M gas; the 400k default runs out.
  sell: (client, wallet, args, memo) => sendWalletTx(client, wallet, "sell", args, { memo, gas: OWNER_SELL_MAX_GAS }),
  vaultVersion,
  createOwnerSwapSchedule,
  getScheduleExecution,
  deleteSchedule,
  submitHcs: submitHcsMessage,
  getTransactionResult,
  findTransactionByMemo,
};

export interface AgentDeps {
  db: Db;
  client: Client;
  config: WorkerConfig;
  log: (message: string) => void;
  chain?: ChainOps;
  /** Throws LockLost when this worker no longer holds the tick lock. Called before anything is sent to Hedera. */
  fence?: () => Promise<void>;
  /** This tick's step log for the operations console; set by `tick`. */
  trace?: Trace;
}

const ev = (deps: AgentDeps, e: TraceEvent) => deps.trace?.add(e);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** An error step: owner-scoped ones keep the message, global ones only its category. */
function evError(deps: AgentDeps, where: string, err: unknown, scope: { owner?: string | null; vault?: string | null; cardId?: string | null } = {}) {
  const message = messageOf(err).slice(0, 300);
  ev(deps, {
    kind: "error",
    status: "fail",
    ...scope,
    detail: { category: errorCategory(message), where, ...(scope.owner ? { message } : {}) },
  });
}

const ops = (deps: AgentDeps) => deps.chain ?? hederaOps;

/** This worker lost the tick lock (its connection dropped): another worker may be trading, so the tick stops. */
export class LockLost extends Error {}

const fence = async (deps: AgentDeps) => deps.fence?.();

/** The vault a card trades from and the account that owns it. */
export interface VaultCtx {
  vault: Address;
  ownerId: string;
  /** Whether the vault has sell(): read once per tick, the first time a sell card of the vault matches. */
  canSell?: boolean;
}

/** True when the vault contract can sell (version 2 or later). Read at most once per vault per tick. */
async function sellingVault(deps: AgentDeps, ctx: VaultCtx): Promise<boolean> {
  ctx.canSell ??= (await ops(deps).vaultVersion(ctx.vault)) >= SELLING_VAULT_VERSION;
  return ctx.canSell;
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

type DecisionRow = typeof decisions.$inferSelect;
type DecisionFields = Pick<DecisionRow, "event" | "verdict" | "failedCheck" | "charterHash" | "txId" | "createdAt">;

/** Who a decision belongs to, for its HCS entry. */
interface LogCtx {
  intent: { hash: string; cardId: string };
  owner: string;
  vault: string | null;
  evidenceHash: string | null;
}

/** The HCS entry of a decision row. Built from the stored row, so a retry writes the same entry the first attempt would have. */
export function decisionMessage(agentId: string, d: DecisionFields, c: LogCtx): HcsDecisionMessage {
  const answer = d.event === "approved" || d.event === "rejected";
  return {
    v: 1,
    type: "decision",
    agent: agentId,
    owner: c.owner,
    ...(c.vault ? { vault: c.vault } : {}),
    intentHash: c.intent.hash,
    cardId: c.intent.cardId,
    verdict: d.verdict,
    // Owner answers have always been logged against the per-trade limit, the only check that asks.
    failedCheck: answer ? "per_trade_limit" : ((d.failedCheck as CheckName | null) ?? null),
    charterHash: d.charterHash,
    txId: d.txId ?? null,
    // Ties the decision to the trades the card's habit was found in.
    ...(c.evidenceHash ? { evidenceHash: c.evidenceHash } : {}),
    ...(d.event !== "evaluated" ? { event: d.event } : {}),
    ts: d.createdAt.toISOString(),
  };
}

/** Write an entry to HCS. A failed write is logged and returned as null: the decision is still stored. */
async function logToHcs(deps: AgentDeps, message: HcsMessage): Promise<number | null> {
  const scope = {
    owner: message.type === "card_update" ? null : (message.owner ?? null),
    vault: message.type === "card_update" ? null : (message.vault ?? null),
    cardId: message.type === "decision" ? message.cardId : null,
  };
  const detail = { type: message.type, ...(message.type === "decision" && message.event ? { event: message.event } : {}) };
  const started = performance.now();
  try {
    const sequence = await ops(deps).submitHcs(deps.client, deps.config.topicId, message);
    ev(deps, { kind: "hcs_write", status: "ok", ...scope, ms: since(started), detail: { ...detail, sequence } });
    return sequence;
  } catch (err) {
    deps.log(`HCS write failed: ${messageOf(err)}`);
    const category = errorCategory(`hcs ${messageOf(err)}`);
    ev(deps, {
      kind: "hcs_write",
      status: "fail",
      ...scope,
      ms: since(started),
      detail: { ...detail, sequence: null, category, ...(scope.owner ? { error: messageOf(err).slice(0, 300) } : {}) },
    });
    evError(deps, "hcs_write", `hcs ${messageOf(err)}`, scope);
    return null;
  }
}

/** Each Charter version is announced on the topic before any decision made under it. */
async function announceCharters(deps: AgentDeps): Promise<void> {
  const pending = await deps.db
    .select({ row: charters, vault: vaults.address })
    .from(charters)
    .leftJoin(vaults, eq(vaults.ownerAccountId, charters.ownerAccountId))
    .where(isNull(charters.hcsSequence))
    .orderBy(asc(charters.createdAt), asc(charters.version));
  for (const { row, vault } of pending) {
    const seq = await logToHcs(deps, {
      v: 1,
      type: "charter",
      agent: deps.config.agentId,
      owner: row.ownerAccountId,
      ...(vault ? { vault } : {}),
      charterHash: row.hash,
      version: row.version,
      ts: new Date().toISOString(),
    });
    if (seq === null) return; // keep the order: retry this version next tick
    await deps.db.update(charters).set({ hcsSequence: seq }).where(eq(charters.id, row.id));
    deps.log(`charter v${row.version} of ${row.ownerAccountId} written to HCS as #${seq}`);
  }
}

/** Read the pool of every token an armed card watches and store one price point each. */
async function recordPrices(deps: AgentDeps, armed: CardRow[], now: Date): Promise<Map<string, PoolState>> {
  const pools = new Map<string, PoolState>();
  for (const tokenId of new Set(armed.map((c) => c.action.tokenOut))) {
    const started = performance.now();
    try {
      const pool = await ops(deps).getPool(tokenId);
      pools.set(tokenId, pool);
      ev(deps, {
        kind: "price_read",
        status: "ok",
        ms: since(started),
        detail: { tokenId, symbol: safeTokenSymbol(pool.token.symbol, tokenId), priceHbar: pool.priceHbar, pool: pool.pair },
      });
      await deps.db.insert(pricePoints).values({
        tokenId,
        price: pool.priceHbar,
        reserveHbar: pool.reserveHbar.toString(),
        reserveToken: pool.reserveToken.toString(),
        at: now,
      });
    } catch (err) {
      deps.log(`price read failed for ${tokenId}: ${err instanceof Error ? err.message : String(err)}`);
      ev(deps, { kind: "price_read", status: "fail", ms: since(started), detail: { tokenId, category: errorCategory(messageOf(err)) } });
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
/**
 * `amountIn` is what goes into the vault call: tinybars for a buy, token units for a sell.
 * `minOut` is the least back: tokens for a buy, tinybars for a sell.
 */
async function act(deps: AgentDeps, ctx: VaultCtx, decision: Decision, intent: Intent, pool: PoolState, amountIn: bigint, minOut: bigint): Promise<Acted> {
  const scope = { owner: ctx.ownerId, vault: ctx.vault, cardId: intent.cardId };
  const sell = intent.side === "sell";
  if (decision.verdict === "ask") {
    await fence(deps);
    const started = performance.now();
    try {
      const { scheduleId } = await ops(deps).createOwnerSwapSchedule(deps.client, {
        wallet: ctx.vault,
        ownerId: ctx.ownerId,
        ...(sell ? { side: "sell" as const } : {}),
        tokenOut: pool.token.address,
        amountInTinybar: amountIn,
        minAmountOut: minOut,
        memo: `alter ask ${intent.id}`,
      });
      deps.log(`asked ${ctx.ownerId}: schedule ${scheduleId}`);
      ev(deps, { kind: "schedule_created", status: "ok", ...scope, ms: since(started), detail: { intentId: intent.id, scheduleId } });
      return { scheduleId };
    } catch (err) {
      deps.log(`could not create the schedule: ${err instanceof Error ? err.message : String(err)}`);
      const error = messageOf(err).slice(0, 300);
      ev(deps, {
        kind: "schedule_created",
        status: "fail",
        ...scope,
        ms: since(started),
        detail: { intentId: intent.id, scheduleId: null, error, category: errorCategory(error) },
      });
      return { scheduleId: null };
    }
  }
  if (decision.verdict !== "allow") return {};
  await fence(deps);
  const started = performance.now();
  const swapEvent = (status: "ok" | "skip" | "fail", txId: string | null, txStatus: string | null, error?: string) =>
    ev(deps, {
      kind: "swap_sent",
      status,
      ...scope,
      ms: since(started),
      detail: { intentId: intent.id, txId, txStatus, amountHbar: intent.amountIn, ...(error ? { error, category: errorCategory(`swap ${error}`) } : {}) },
    });
  let tx: TxOutcome;
  try {
    // The memo ties the transaction to its intent, so a trade sent before a crash can be found on the mirror node.
    const send = sell ? ops(deps).sell : ops(deps).swap;
    tx = await send(deps.client, ctx.vault, [pool.token.address, amountIn, minOut], `alter intent ${intent.id}`);
  } catch (err) {
    swapEvent("fail", null, null, messageOf(err).slice(0, 300));
    throw err;
  }
  // skip: sent, but its result is not known yet; reconcile settles it later.
  swapEvent(tx.ok ? "ok" : tx.status === TX_STATUS_UNKNOWN ? "skip" : "fail", tx.txId ?? null, tx.status ?? null, tx.ok ? undefined : (tx.revert ?? tx.error));
  return { tx };
}

const ZERO_ADDRESS = /^0x0{40}$/i;
const REVOKED_DETAIL = "You revoked the agent's key on your vault, so it no longer trades or asks.";

/** The owner revoked the agent: the vault's agent is the zero address. */
export const agentRevoked = (wallet: WalletState) => ZERO_ADDRESS.test(wallet.agent);

/** Core has no revoke check, so a revoked agent is refused on the "paused" check with its own wording. */
function refusedRevoked(decision: Decision): Decision {
  return {
    ...decision,
    checks: decision.checks.map((c) => (c.name === "paused" ? { ...c, detail: REVOKED_DETAIL } : c)),
    explanation: `Refused. ${REVOKED_DETAIL}`,
  };
}

const round = (n: number, digits: number) => (Number.isFinite(n) ? Number(n.toFixed(digits)) : null);

/** The numbers behind a card's three conditions, for its card_eval step. */
function conditionDetail(card: Card, market: MarketState, agent: CardAgentState) {
  const c = card.conditions;
  const results = checkCard(card, market, agent);
  const pass = (name: string) => results.find((r) => r.name === name)?.pass ?? false;
  const change = priceChangePct(market, c.windowMin);
  const minutesSince = agent.lastTradeAt === null ? null : (Date.parse(market.now) - Date.parse(agent.lastTradeAt)) / 60_000;
  return {
    trigger: { changePct: change === null ? null : round(change, 3), thresholdPct: c.priceChangePct, windowMin: c.windowMin, pass: pass("price_change") },
    cooldown: { pass: pass("cooldown"), minutesSince: minutesSince === null ? null : round(minutesSince, 1), waitMin: c.minMinutesSinceLastTrade },
    exposure: { pct: round(agent.exposurePct, 2), maxPct: c.maxExposurePct, pass: pass("exposure") },
  };
}

async function runCard(
  deps: AgentDeps,
  ctx: VaultCtx,
  card: CardRow,
  charter: Charter,
  pool: PoolState,
  wallet: WalletState,
  state: AgentState,
  budget: GasBudget,
  now: Date,
): Promise<boolean> {
  const { db } = deps;
  const tokenId = card.action.tokenOut;
  const scope = { owner: ctx.ownerId, vault: ctx.vault, cardId: card.id };
  const skip = (outcome: CardEvalOutcome) => {
    ev(deps, { kind: "card_eval", status: "skip", ...scope, detail: { tokenId, outcome } });
    return false;
  };

  // A card with an ask still waiting for the owner stays quiet.
  const waiting = await db
    .select({ id: approvals.id })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .where(and(eq(intents.cardId, card.id), eq(approvals.status, "pending")))
    .limit(1);
  if (waiting.length > 0) return skip("waiting_approval");

  // At least MIN_GAP_AFTER_TRADE_MIN after a trade of this token by any of the owner's cards that went through
  // or may have, whatever the card's own cooldown: several cards on one token never stack buys on one move.
  const [lastTrade] = await db
    .select({ at: decisions.createdAt })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(eq(cards.ownerAccountId, ctx.ownerId), eq(intents.tokenOut, tokenId), inArray(decisions.txStatus, [...TRADED_STATUSES])))
    .orderBy(desc(decisions.id))
    .limit(1);
  if (inTradeGap(lastTrade?.at, now)) return skip("trade_gap");
  // Over the fee allowance, one refusal per owner per day is logged and the owner's cards stay quiet after it.
  if (budget.capped && budget.refused) return skip("gas_capped");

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
  if (backingOff(refusalBackoff(recent, card.conditions.minMinutesSinceLastTrade), now)) return skip("backing_off");

  const windowStart = new Date(now.getTime() - card.conditions.windowMin * 60_000);
  const revoked = agentRevoked(wallet);
  // A revoked agent refuses once per dip: the move behind the last refusal is still inside the card's window.
  const [newest] = recent;
  if (revoked && newest?.verdict === "refuse" && newest.failedCheck === "paused" && newest.createdAt >= windowStart) return skip("revoked");
  const history = await db
    .select({ at: pricePoints.at, price: pricePoints.price })
    .from(pricePoints)
    .where(and(eq(pricePoints.tokenId, tokenId), gte(pricePoints.at, windowStart)))
    .orderBy(asc(pricePoints.at));
  // Every intent counts, also one still pending (no decision yet) from a run that crashed mid-trade.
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
  const matched = matchCard(coreCard, market, cardState);
  ev(deps, {
    kind: "card_eval",
    status: matched ? "ok" : "skip",
    ...scope,
    detail: { tokenId, outcome: matched ? "trigger" : "no_trigger", ...conditionDetail(coreCard, market, cardState) },
  });
  if (!matched) return false;

  // The card matched: build the intent from a live quote, then let the pure policy engine decide.
  const action = card.action;
  let spot: bigint;
  let quoted: bigint;
  let amountIn: bigint;
  let sale: { hbar: number; tokens: number } | undefined;
  if (action.side === "sell") {
    // Only a vault that can sell is asked to: one from before selling existed has no sell().
    if ((await sellingVault(deps, ctx)) === false) return skip("vault_cannot_sell");
    amountIn = sellUnits(held, action.sellPct);
    spot = spotHbarOut(amountIn, pool.priceHbar, pool.token.decimals);
    // A sale too small to be worth the agent's gas is not made; the floor is the one buy cards have.
    if (amountIn <= 0n || fromTinybar(spot) < CARD_MIN_SIZE_HBAR) return skip("too_small");
    quoted = await ops(deps).quoteTokenToHbar(amountIn, pool.token.address);
    sale = { hbar: fromTinybar(quoted), tokens: Number(amountIn) / 10 ** pool.token.decimals };
  } else {
    amountIn = toTinybar(action.sizeAmount);
    spot = spotOut(action.sizeAmount, pool.priceHbar, pool.token.decimals);
    quoted = await ops(deps).quoteHbarToToken(amountIn, pool.token.address);
  }
  const intent = buildIntent({
    id: randomUUID(),
    card: coreCard,
    tokenSymbol: safeTokenSymbol(pool.token.symbol, tokenId),
    market,
    agent: cardState,
    slippageBps: expectedSlippageBps(spot, quoted),
    ...(sale ? { sale } : {}),
  });
  // No trade and no ask while revoked: an ownerSwap schedule needs no agent role, so the vault alone would not stop it.
  const evaluated = revoked ? refusedRevoked(evaluate(intent, charter, { ...state, paused: true })) : evaluate(intent, charter, state);
  const decision = budget.capped && !revoked ? refusedGas(evaluated) : evaluated;
  if (budget.capped) budget.refused = true;
  const minOut = minOutFor(spot, charter.maxSlippageBps);
  deps.log(`card ${card.id.slice(0, 8)} matched -> ${decision.verdict}${decision.failedCheck ? ` (${decision.failedCheck})` : ""}`);
  for (const c of decision.checks) ev(deps, { kind: "charter_check", status: c.pass ? "ok" : "fail", ...scope, detail: { name: c.name, pass: c.pass, detail: c.detail } });
  ev(deps, {
    kind: "decision",
    status: "ok",
    ...scope,
    detail: { verdict: decision.verdict, rule: decision.failedCheck ?? null, intentId: intent.id, tokenId, amountHbar: intent.amountIn },
  });

  // Stored before anything is sent: after a crash this intent, still without a decision, keeps the card in cooldown.
  const intentHash = sha256(intentHashInput(intent));
  await db.insert(intents).values({
    id: intent.id,
    cardId: card.id,
    tokenIn: intent.tokenIn,
    tokenOut: intent.tokenOut,
    tokenOutSymbol: intent.tokenOutSymbol ?? null,
    side: intent.side ?? null,
    amountIn: intent.amountIn,
    tokenAmount: intent.tokenAmount ?? null,
    expectedSlippageBps: intent.expectedSlippageBps,
    hash: intentHash,
    reason: intent.reason,
    createdAt: now,
  });

  let acted: Acted = {};
  let explanation = decision.explanation;
  try {
    acted = await act(deps, ctx, decision, intent, pool, amountIn, minOut);
  } catch (err) {
    if (err instanceof LockLost) throw err;
    explanation += ` The trade could not be sent: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (acted.tx?.ok) {
    state.spentTodayAmount += intent.amountIn;
    const sym = safeTokenSymbol(pool.token.symbol, tokenId);
    deps.log(
      intent.side === "sell"
        ? `sold ${intent.tokenAmount} ${sym} -> ~${intent.amountIn} HBAR from ${ctx.vault}: ${acted.tx.txId}`
        : `traded ${intent.amountIn} HBAR -> ${sym} from ${ctx.vault}: ${acted.tx.txId}`,
    );
  } else if (acted.tx?.status === TX_STATUS_UNKNOWN) {
    // It may have gone through: count it against today's spend and keep its txId so it can be checked.
    state.spentTodayAmount += intent.amountIn;
    explanation += ` The trade was sent as ${acted.tx.txId}, but its result could not be read in time, so it may or may not have gone through.`;
    deps.log(`trade ${acted.tx.txId} from ${ctx.vault} sent but unconfirmed: ${acted.tx.error ?? "no receipt"}`);
  } else if (acted.tx) {
    explanation += ` ${revertWords(acted.tx.revert, acted.tx.status)}`;
  }

  const row = {
    intentId: intent.id,
    event: "evaluated" as const,
    verdict: decision.verdict,
    checks: decision.checks,
    failedCheck: decision.failedCheck ?? null,
    charterHash: decision.charterHash,
    explanation,
    txId: acted.tx?.txId ?? null,
    txStatus: acted.tx?.status ?? null,
    createdAt: now,
  };
  const logCtx: LogCtx = { intent: { hash: intentHash, cardId: card.id }, owner: ctx.ownerId, vault: ctx.vault, evidenceHash: card.evidenceHash };
  const hcsSequence = await logToHcs(deps, decisionMessage(deps.config.agentId, row, logCtx));

  await db.transaction(async (tx) => {
    await tx.insert(decisions).values({ ...row, hcsSequence });
    if (decision.verdict === "ask") {
      // No schedule means nothing the owner could sign, so the ask is closed at once instead of waiting forever.
      const unsignable = !acted.scheduleId;
      await tx.insert(approvals).values({
        ownerAccountId: ctx.ownerId,
        intentId: intent.id,
        scheduleId: acted.scheduleId ?? null,
        minAmountOut: minOut.toString(),
        ...(unsignable ? { status: "rejected" as const, note: `${SCHEDULE_GONE_NOTE} (it could not be created)`, decidedAt: now } : {}),
      });
    }
  });
  return true;
}

/** A reconcile step of one owner's ask or trade. */
function reconciled(deps: AgentDeps, owner: string, detail: AgentEventDetail<"reconcile">, scope: { vault?: string | null; cardId?: string | null } = {}) {
  ev(deps, { kind: "reconcile", status: "ok", owner, ...scope, detail });
}

/** Start of the note on an ask whose schedule can no longer run. */
const SCHEDULE_GONE_NOTE = "The scheduled transaction can no longer be signed";
/** A pending ask whose schedule cannot be read is closed this long after it was made: its schedule has lapsed by then. */
export const UNREADABLE_ASK_CLOSE_MS = SCHEDULE_LIFE_MS + 5 * 60_000;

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
    try {
      const run = a.scheduleId ? await ops(deps).getScheduleExecution(a.scheduleId) : { executedAt: null, result: null, gone: "missing" as const };
      if (run.gone) {
        // Signed, but the schedule is gone without running: close it so it is logged once instead of waiting forever.
        const note = `${SCHEDULE_GONE_NOTE} (${run.gone} before it ran)${a.note ? `. Your note: ${a.note}` : ""}`;
        const closed = await deps.db
          .update(approvals)
          .set({ txStatus: `SCHEDULE_${run.gone.toUpperCase()}`, note })
          .where(and(eq(approvals.id, a.id), eq(approvals.txStatus, SIGNED_NOT_YET_EXECUTED)))
          .returning({ id: approvals.id });
        if (closed.length) {
          deps.log(`schedule ${a.scheduleId ?? "(none)"} ${run.gone} after it was signed; the ask is closed`);
          reconciled(deps, a.ownerAccountId, { what: "ask_signed_gone", approvalId: a.id, scheduleId: a.scheduleId, txStatus: `SCHEDULE_${run.gone.toUpperCase()}` });
        }
        continue;
      }
      if (!run.executedAt || !run.result) continue;
      await deps.db.update(approvals).set({ txId: run.executedAt, txStatus: run.result }).where(eq(approvals.id, a.id));
      reconciled(deps, a.ownerAccountId, { what: "ask_signed_result", approvalId: a.id, scheduleId: a.scheduleId, txId: run.executedAt, txStatus: run.result });
    } catch (err) {
      deps.log(`could not read schedule ${a.scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
      evError(deps, "schedule_read", err, { owner: a.ownerAccountId });
    }
  }

  const pending = await deps.db.select().from(approvals).where(eq(approvals.status, "pending"));
  for (const a of pending) {
    if (!a.scheduleId) continue;
    try {
      const run = await ops(deps).getScheduleExecution(a.scheduleId);
      if (run.gone) {
        // Deleted or expired without running: nobody can sign it any more, so the ask is closed.
        const closed = await deps.db
          .update(approvals)
          .set({ status: "rejected", note: `${SCHEDULE_GONE_NOTE} (${run.gone})`, decidedAt: new Date() })
          .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
          .returning({ id: approvals.id });
        if (closed.length) {
          deps.log(`schedule ${a.scheduleId} ${run.gone} without being signed; the ask is closed`);
          reconciled(deps, a.ownerAccountId, { what: "ask_closed", approvalId: a.id, scheduleId: a.scheduleId, txStatus: `SCHEDULE_${run.gone.toUpperCase()}` });
        }
        continue;
      }
      // Wait until the mirror node shows how the scheduled call ended; never record a guess.
      if (!run.executedAt || !run.result) continue;
      const updated = await deps.db
        .update(approvals)
        .set({ status: "approved", txId: run.executedAt, txStatus: run.result, decidedAt: new Date() })
        .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
        .returning({ id: approvals.id });
      if (updated.length) {
        deps.log(`schedule ${a.scheduleId} was signed on Hedera outside the dashboard: ${run.result}`);
        reconciled(deps, a.ownerAccountId, { what: "ask_approved_elsewhere", approvalId: a.id, scheduleId: a.scheduleId, txId: run.executedAt, txStatus: run.result });
      }
    } catch (err) {
      deps.log(`could not read schedule ${a.scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
      evError(deps, "schedule_read", err, { owner: a.ownerAccountId });
      // An unreadable ask must not mute its card forever; closeTurnedDownSchedules checks it again later.
      if (Date.now() - a.createdAt.getTime() < UNREADABLE_ASK_CLOSE_MS) continue;
      const closed = await deps.db
        .update(approvals)
        .set({ status: "rejected", note: `${SCHEDULE_GONE_NOTE} (expired; its status could not be read)`, decidedAt: new Date() })
        .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
        .returning({ id: approvals.id });
      if (closed.length) {
        deps.log(`ask ${a.id.slice(0, 8)} closed: schedule ${a.scheduleId} unreadable past its life`);
        reconciled(deps, a.ownerAccountId, { what: "ask_closed", approvalId: a.id, scheduleId: a.scheduleId, txStatus: null });
      }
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
    .select({ approval: approvals, intent: intents, evidenceHash: cards.evidenceHash, vault: vaults.address })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, approvals.ownerAccountId))
    .where(and(isNull(approvals.loggedAt), ne(approvals.status, "pending")))
    .orderBy(asc(approvals.createdAt));

  for (const { approval, intent, evidenceHash, vault } of rows) {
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
    // Withdraw the proposal so it can never be signed later; a failed delete is retried by closeTurnedDownSchedules.
    let closedNow = approved || !approval.scheduleId;
    const scope = { owner: approval.ownerAccountId, vault, cardId: intent.cardId };
    if (!approved && approval.scheduleId && !gone) closedNow = await withdrawSchedule(deps, approval.scheduleId, scope);

    const now = new Date();
    const answer = {
      event: approved ? ("approved" as const) : ("rejected" as const),
      verdict: "ask" as const,
      failedCheck: asked.failedCheck,
      charterHash: asked.charterHash,
      txId: approval.txId,
      createdAt: now,
    };
    const hcsSequence = await logToHcs(
      deps,
      decisionMessage(deps.config.agentId, answer, { intent, owner: approval.ownerAccountId, vault, evidenceHash }),
    );
    const what = approval.scheduleId
      ? "the trade the agent proposed above your per-trade limit"
      : "the trade above your per-trade limit, sent with your key (old demo shortcut)";
    const explanation = approved
      ? approval.txStatus === "SUCCESS"
        ? `You signed ${what}, and it went through.`
        : approval.txStatus?.startsWith("SCHEDULE_")
          ? `You signed ${what}, but its schedule is gone (${approval.txStatus.slice(9).toLowerCase()}) and never ran, so nothing was bought.`
        : `You signed ${what}, but it failed on-chain and nothing was bought (${approval.txStatus}).`
      : gone
        ? `${approval.note}. You did not sign it, so nothing was traded.`
        : `You turned down ${what}. Nothing was traded.${approval.note ? ` Note: ${approval.note}` : ""}`;

    await db.transaction(async (tx) => {
      await tx.insert(decisions).values({ ...answer, intentId: intent.id, checks: asked.checks, explanation, txStatus: approval.txStatus, hcsSequence });
      await tx
        .update(approvals)
        .set({ loggedAt: now, ...(closedNow ? { scheduleClosedAt: now } : {}) })
        .where(eq(approvals.id, approval.id));
    });
    deps.log(`owner ${approval.status} ask ${approval.id.slice(0, 8)}; logged to HCS as #${hcsSequence ?? "?"}`);
    reconciled(
      deps,
      approval.ownerAccountId,
      { what: "answer_logged", approvalId: approval.id, intentId: intent.id, scheduleId: approval.scheduleId, txId: approval.txId, txStatus: approval.txStatus },
      scope,
    );
  }
}

/** Delete a schedule the owner turned down. False when the delete failed; it is retried on a later tick. */
async function withdrawSchedule(
  deps: AgentDeps,
  scheduleId: string,
  scope: { owner: string; vault: string | null; cardId: string },
): Promise<boolean> {
  await fence(deps);
  const started = performance.now();
  try {
    await ops(deps).deleteSchedule(deps.client, scheduleId);
    ev(deps, { kind: "schedule_deleted", status: "ok", ...scope, ms: since(started), detail: { scheduleId } });
    return true;
  } catch (err) {
    deps.log(`could not delete schedule ${scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
    const error = messageOf(err).slice(0, 300);
    ev(deps, { kind: "schedule_deleted", status: "fail", ...scope, ms: since(started), detail: { scheduleId, error, category: errorCategory(error) } });
    return false;
  }
}

const RECONCILE_BATCH = 10;

/**
 * A turned-down ask's schedule stays open until it is deleted, has lapsed, or is seen to have run.
 * A failed delete is retried here, and a schedule the owner signed elsewhere before it was withdrawn is logged as executed.
 */
async function closeTurnedDownSchedules(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const open = await db
    .select({ approval: approvals, intent: intents, evidenceHash: cards.evidenceHash, vault: vaults.address })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, approvals.ownerAccountId))
    .where(and(eq(approvals.status, "rejected"), isNotNull(approvals.loggedAt), isNotNull(approvals.scheduleId), isNull(approvals.scheduleClosedAt)))
    .orderBy(asc(approvals.createdAt))
    .limit(RECONCILE_BATCH);
  for (const { approval, intent, evidenceHash, vault } of open) {
    const scheduleId = approval.scheduleId!;
    const scope = { owner: approval.ownerAccountId, vault, cardId: intent.cardId };
    let run;
    try {
      run = await ops(deps).getScheduleExecution(scheduleId);
    } catch (err) {
      deps.log(`could not read schedule ${scheduleId}: ${err instanceof Error ? err.message : String(err)}`);
      evError(deps, "schedule_read", err, scope);
      continue;
    }
    if (run.executedAt) {
      if (!run.result) continue;
      const [asked] = await db
        .select()
        .from(decisions)
        .where(and(eq(decisions.intentId, intent.id), eq(decisions.event, "evaluated")))
        .limit(1);
      if (!asked) continue;
      const now = new Date();
      const row = {
        intentId: intent.id,
        event: "approved" as const,
        verdict: "ask" as const,
        checks: asked.checks,
        failedCheck: asked.failedCheck,
        charterHash: asked.charterHash,
        explanation:
          "You turned down the trade the agent proposed above your per-trade limit, but its schedule was signed on Hedera before it could be withdrawn, and it ran. " +
          (run.result === "SUCCESS" ? "The trade went through." : `It failed on-chain and nothing was bought (${run.result}).`),
        txId: run.executedAt,
        txStatus: run.result,
        createdAt: now,
      };
      const hcsSequence = await logToHcs(deps, decisionMessage(deps.config.agentId, row, { intent, owner: approval.ownerAccountId, vault, evidenceHash }));
      await db.transaction(async (tx) => {
        await tx.insert(decisions).values({ ...row, hcsSequence });
        await tx
          .update(approvals)
          .set({ status: "approved", txId: run.executedAt, txStatus: run.result, scheduleClosedAt: now })
          .where(eq(approvals.id, approval.id));
      });
      deps.log(`schedule ${scheduleId} ran after the owner turned it down: ${run.result}`);
      reconciled(
        deps,
        approval.ownerAccountId,
        { what: "schedule_ran_after_reject", approvalId: approval.id, intentId: intent.id, scheduleId, txId: run.executedAt, txStatus: run.result },
        scope,
      );
      continue;
    }
    if (!run.gone && !(await withdrawSchedule(deps, scheduleId, scope))) continue;
    await db.update(approvals).set({ scheduleClosedAt: new Date() }).where(eq(approvals.id, approval.id));
    deps.log(`schedule ${scheduleId} of a turned-down ask is closed (${run.gone ?? "deleted"})`);
    reconciled(deps, approval.ownerAccountId, { what: "schedule_closed", approvalId: approval.id, intentId: intent.id, scheduleId, txStatus: run.gone ?? "deleted" }, scope);
  }
}

const HCS_RETRY_BATCH = 10;
/** Rows whose entry can never be written (it fails validation); skipped for the life of the process. */
const unloggable = new Set<number>();

/** Write the HCS entries that failed earlier, oldest first, and store their sequence numbers. Stops at the first failed write. */
async function retryHcs(deps: AgentDeps): Promise<void> {
  const rows = await deps.db
    .select({ d: decisions, intent: intents, owner: cards.ownerAccountId, evidenceHash: cards.evidenceHash, vault: vaults.address })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, cards.ownerAccountId))
    .where(and(isNull(decisions.hcsSequence), unloggable.size ? notInArray(decisions.id, [...unloggable]) : undefined))
    .orderBy(asc(decisions.id))
    .limit(HCS_RETRY_BATCH);
  for (const { d, intent, owner, evidenceHash, vault } of rows) {
    const scope = { owner, vault, cardId: intent.cardId };
    const message = decisionMessage(deps.config.agentId, d, { intent, owner, vault, evidenceHash });
    try {
      encodeHcsMessage(HcsMessageSchema.parse(message));
    } catch (err) {
      unloggable.add(d.id);
      deps.log(`decision ${d.id} cannot be written to HCS: ${err instanceof Error ? err.message : String(err)}`);
      ev(deps, { kind: "hcs_retry", status: "fail", ...scope, detail: { decisionId: d.id, sequence: null, error: messageOf(err).slice(0, 300), category: "hcs" } });
      continue;
    }
    const seq = await logToHcs(deps, message);
    ev(deps, { kind: "hcs_retry", status: seq === null ? "fail" : "ok", ...scope, detail: { decisionId: d.id, sequence: seq } });
    if (seq === null) return;
    await deps.db.update(decisions).set({ hcsSequence: seq }).where(and(eq(decisions.id, d.id), isNull(decisions.hcsSequence)));
    deps.log(`decision ${d.id} written to HCS as #${seq} on retry`);
  }
}

/** Status stored when a trade never reached the network: the mirror node has no record of it long after it was sent. */
export const TX_STATUS_NOT_FOUND = "NOT_FOUND";
/** The longest a transaction can take to reach consensus (its valid duration) plus generous mirror node lag. */
export const NOT_FOUND_AFTER_MS = 15 * 60_000;
/** An intent with no decision this old was left by a worker that stopped mid-trade. */
export const ORPHAN_MIN_AGE_MS = 2 * 60_000;
/** Orphans are looked up for this long; a trade sent for one reaches the mirror node well before. */
export const ORPHAN_MAX_AGE_MS = 60 * 60_000;

function settledWords(txId: string, status: string): string {
  if (status === "SUCCESS") return `The trade sent as ${txId} went through.`;
  if (status === TX_STATUS_NOT_FOUND) return `The trade sent as ${txId} never reached Hedera, so nothing was traded.`;
  return `The trade sent as ${txId} did not go through. ${revertWords(undefined, status)}`;
}

/**
 * Settle trades whose result was never read: an UNKNOWN trade gets a "settled" row with its real status,
 * and an intent a crashed worker left without a decision gets the decision its trade, if any, shows.
 */
async function reconcileTrades(deps: AgentDeps, now: Date): Promise<void> {
  const { db } = deps;
  const unknown = await db
    .select({ d: decisions, intent: intents, owner: cards.ownerAccountId, evidenceHash: cards.evidenceHash, vault: vaults.address })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, cards.ownerAccountId))
    .where(
      and(
        eq(decisions.event, "evaluated"),
        eq(decisions.txStatus, TX_STATUS_UNKNOWN),
        isNotNull(decisions.txId),
        sql`not exists (select 1 from ${decisions} s where s.intent_id = ${decisions.intentId} and s.event = 'settled')`,
      ),
    )
    .orderBy(asc(decisions.id))
    .limit(RECONCILE_BATCH);
  for (const { d, intent, owner, evidenceHash, vault } of unknown) {
    const txId = d.txId!;
    let status: string;
    try {
      const found = await ops(deps).getTransactionResult(txId);
      if (found) status = found.status;
      else if (now.getTime() - d.createdAt.getTime() > NOT_FOUND_AFTER_MS) status = TX_STATUS_NOT_FOUND;
      else continue;
    } catch (err) {
      deps.log(`could not read trade ${txId}: ${err instanceof Error ? err.message : String(err)}`);
      evError(deps, "trade_read", err, { owner, vault, cardId: intent.cardId });
      continue;
    }
    const row = {
      intentId: d.intentId,
      event: "settled" as const,
      verdict: d.verdict,
      checks: d.checks,
      failedCheck: d.failedCheck,
      charterHash: d.charterHash,
      explanation: settledWords(txId, status),
      txId,
      txStatus: status,
      createdAt: now,
    };
    const hcsSequence = await logToHcs(deps, decisionMessage(deps.config.agentId, row, { intent, owner, vault, evidenceHash }));
    await db.insert(decisions).values({ ...row, hcsSequence });
    deps.log(`trade ${txId} settled: ${status}`);
    reconciled(deps, owner, { what: "trade_settled", intentId: d.intentId, txId, txStatus: status }, { vault, cardId: intent.cardId });
  }

  const orphans = await db
    .select({ intent: intents, owner: cards.ownerAccountId, evidenceHash: cards.evidenceHash, vault: vaults.address })
    .from(intents)
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, cards.ownerAccountId))
    .where(
      and(
        lt(intents.createdAt, new Date(now.getTime() - ORPHAN_MIN_AGE_MS)),
        gte(intents.createdAt, new Date(now.getTime() - ORPHAN_MAX_AGE_MS)),
        sql`not exists (select 1 from ${decisions} where ${decisions.intentId} = ${intents.id})`,
      ),
    )
    .orderBy(asc(intents.createdAt))
    .limit(RECONCILE_BATCH);
  for (const { intent, owner, evidenceHash, vault } of orphans) {
    let found;
    try {
      const from = new Date(intent.createdAt.getTime() - 10_000);
      found = await ops(deps).findTransactionByMemo(deps.config.agentId, `alter intent ${intent.id}`, from, new Date(intent.createdAt.getTime() + 5 * 60_000));
    } catch (err) {
      deps.log(`could not look up the trade of intent ${intent.id.slice(0, 8)}: ${err instanceof Error ? err.message : String(err)}`);
      evError(deps, "trade_lookup", err, { owner, vault, cardId: intent.cardId });
      continue;
    }
    // Only allowed trades carry this memo; an intent with nothing on Hedera traded nothing and keeps only its cooldown.
    if (!found) continue;
    const [charter] = await db
      .select({ hash: charters.hash })
      .from(charters)
      .where(and(eq(charters.ownerAccountId, owner), lte(charters.createdAt, intent.createdAt)))
      .orderBy(desc(charters.version))
      .limit(1);
    if (!charter) {
      deps.log(`trade ${found.txId} of intent ${intent.id.slice(0, 8)} found, but no Charter was in force; not logged`);
      continue;
    }
    const row = {
      intentId: intent.id,
      event: "evaluated" as const,
      verdict: "allow" as const,
      checks: [],
      failedCheck: null,
      charterHash: charter.hash,
      explanation: `Alter's worker stopped after sending this trade, before it stored the decision. ${settledWords(found.txId, found.status)}`,
      txId: found.txId,
      txStatus: found.status,
      createdAt: now,
    };
    const hcsSequence = await logToHcs(deps, decisionMessage(deps.config.agentId, row, { intent, owner, vault, evidenceHash }));
    await db.insert(decisions).values({ ...row, hcsSequence });
    deps.log(`trade ${found.txId} of intent ${intent.id.slice(0, 8)} recovered: ${found.status}`);
    reconciled(deps, owner, { what: "orphan_recovered", intentId: intent.id, txId: found.txId, txStatus: found.status }, { vault, cardId: intent.cardId });
  }
}


/** The agent's fee spend for one owner in one UTC day, and whether the one refusal it causes was already made. */
export interface GasBudget {
  capped: boolean;
  refused: boolean;
}

const GAS_CAP_EXPLANATION = "Refused. Alter has used up today's fee allowance for your vault, so it waits until tomorrow (UTC) to trade or ask again.";

const startOfUtcDay = (now: Date) => new Date(Math.floor(now.getTime() / 86_400_000) * 86_400_000);

/** Estimated HBAR the agent spent on fees for this owner since the start of the UTC day. */
export async function agentFeesToday(db: Db, owner: string, now: Date): Promise<number> {
  const [r] = await db
    .select({
      rows: count(),
      swaps: sql<number>`count(*) filter (where ${decisions.event} = 'evaluated' and ${decisions.txId} is not null)`.mapWith(Number),
      schedules: sql<number>`count(*) filter (where (${decisions.event} = 'evaluated' and ${decisions.verdict} = 'ask') or ${decisions.event} = 'rejected')`.mapWith(Number),
    })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(eq(cards.ownerAccountId, owner), gte(decisions.createdAt, startOfUtcDay(now))));
  if (!r) return 0;
  return r.rows * AGENT_FEE_HBAR.hcs + r.swaps * AGENT_FEE_HBAR.swap + r.schedules * AGENT_FEE_HBAR.schedule;
}

async function gasBudget(deps: AgentDeps, owner: string, now: Date): Promise<GasBudget> {
  const cap = deps.config.maxGasHbarPerOwnerDay ?? DEFAULT_MAX_GAS_HBAR_PER_OWNER_DAY;
  if ((await agentFeesToday(deps.db, owner, now)) < cap) return { capped: false, refused: false };
  const [already] = await deps.db
    .select({ id: decisions.id })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(eq(cards.ownerAccountId, owner), eq(decisions.explanation, GAS_CAP_EXPLANATION), gte(decisions.createdAt, startOfUtcDay(now))))
    .limit(1);
  if (!already) deps.log(`${owner} is over the agent fee allowance of ${cap} HBAR today; refusing once`);
  return { capped: true, refused: Boolean(already) };
}

/** Over the fee allowance: refused on the daily cap check, with its own wording. */
function refusedGas(decision: Decision): Decision {
  const detail = "Alter has used up today's fee allowance for your vault.";
  const checks = decision.checks.some((c) => c.name === "daily_cap")
    ? decision.checks.map((c) => (c.name === "daily_cap" ? { ...c, pass: false, detail } : c))
    : [...decision.checks, { name: "daily_cap" as const, pass: false, detail }];
  return { ...decision, verdict: "refuse", failedCheck: "daily_cap", checks, explanation: GAS_CAP_EXPLANATION };
}

/** Advisory lock key held for the length of a tick, so only one worker trades at a time. */
export const TICK_LOCK_KEY = 0x414c5452;

/**
 * One pass of the agent loop, run by one worker at a time: a second worker (a rolling
 * deploy, a stray replica) that finds the lock taken skips its tick.
 */
export async function tick(deps: AgentDeps): Promise<TickSummary> {
  const trace = new Trace();
  const traced: AgentDeps = { ...deps, trace };
  const started = performance.now();
  trace.add({ kind: "tick_start", status: "ok", detail: {} });
  let summary: TickSummary | undefined;
  let failure: unknown = null;
  try {
    summary = await lockedTick(traced);
    return summary;
  } catch (err) {
    failure = err;
    evError(traced, "tick", err);
    throw err;
  } finally {
    const durationMs = since(started);
    const errorText = failure !== null ? messageOf(failure) : (summary?.error ?? null);
    trace.add({
      kind: "tick_end",
      status: failure !== null ? "fail" : summary?.skipped ? "skip" : "ok",
      ms: durationMs,
      detail: {
        vaultsRead: summary?.vaultsRead ?? 0,
        cardsEvaluated: trace.count("card_eval"),
        triggers: trace.count("card_eval", (d) => d.outcome === "trigger"),
        decisions: trace.count("decision"),
        durationMs,
        error: errorText === null ? null : errorCategory(errorText),
      },
    });
    // Never fails the tick: a failed write is logged and dropped.
    await trace.flush(deps.db, deps.log);
  }
}

async function lockedTick(deps: AgentDeps): Promise<TickSummary> {
  const conn = await deps.db.$client.connect();
  let broken: Error | undefined;
  // A dropped lock connection must not crash the process; the fence reports it instead.
  const onError = (err: Error) => {
    broken = err;
  };
  conn.on("error", onError);
  try {
    const { rows } = await conn.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [TICK_LOCK_KEY]);
    if (!rows[0]?.locked) {
      deps.log("another worker is running a tick; skipped");
      ev(deps, { kind: "lock", status: "skip", detail: { acquired: false } });
      return { vaultsRead: 0, skipped: true };
    }
    ev(deps, { kind: "lock", status: "ok", detail: { acquired: true } });
    await pruneEvents(deps.db, deps.log);
    // Fencing: before anything is sent, the lock must still be held on this very connection.
    const fenceCheck = async () => {
      let held = false;
      try {
        const res = await conn.query<{ held: boolean }>(
          "select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted and objid::bigint = $1 and objsubid = 1) as held",
          [TICK_LOCK_KEY],
        );
        held = res.rows[0]?.held === true;
      } catch (err) {
        throw new LockLost(`tick lock connection lost: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!held) throw new LockLost("tick lock no longer held");
    };
    try {
      return await runTick({ ...deps, fence: fenceCheck });
    } finally {
      await conn.query("select pg_advisory_unlock($1)", [TICK_LOCK_KEY]).catch((err: Error) => {
        broken = err;
      });
    }
  } finally {
    // A connection that could not unlock is dropped, which frees the lock.
    conn.off("error", onError);
    conn.release(broken);
  }
}

const hbar = (tinybar: bigint) => Number(tinybar) / 1e8;

/** Read the owner's vault, with a vault_read step either way. */
async function readVault(deps: AgentDeps, ctx: VaultCtx): Promise<WalletState> {
  const scope = { owner: ctx.ownerId, vault: ctx.vault };
  const started = performance.now();
  try {
    const w = await ops(deps).readWallet(ctx.vault);
    ev(deps, {
      kind: "vault_read",
      status: "ok",
      ...scope,
      ms: since(started),
      detail: {
        vault: ctx.vault,
        balanceHbar: hbar(w.balance),
        tokens: w.tokens.map((t) => ({ tokenId: t.tokenId, balance: t.balance.toString() })),
        paused: w.paused,
        agentSet: !agentRevoked(w),
        spentTodayHbar: hbar(w.spentToday),
        perTradeLimitHbar: hbar(w.perTradeLimit),
        dailyCapHbar: hbar(w.dailyCap),
      },
    });
    return w;
  } catch (err) {
    const error = messageOf(err).slice(0, 300);
    ev(deps, { kind: "vault_read", status: "fail", ...scope, ms: since(started), detail: { vault: ctx.vault, error, category: errorCategory(error) } });
    throw err;
  }
}

/** An owner's cards in the order they are tried: per token, the deepest trigger first, then the oldest card. */
export function byTrigger<C extends { action: { tokenOut: string }; conditions: { priceChangePct: number } }>(list: C[]): C[] {
  return list
    .map((card, i) => ({ card, i }))
    .sort((a, b) => Math.abs(b.card.conditions.priceChangePct) - Math.abs(a.card.conditions.priceChangePct) || a.i - b.i)
    .map((x) => x.card);
}

/** Every owner with an armed card is run against its own vault and Charter. */
async function runTick(deps: AgentDeps): Promise<TickSummary> {
  const { db } = deps;
  const now = new Date();

  await announceCharters(deps);
  await retryHcs(deps);
  await syncSignedSchedules(deps);
  await logOwnerAnswers(deps);
  await closeTurnedDownSchedules(deps);
  await reconcileTrades(deps, now);
  // Trades owners confirmed in the chat for the agent to send. A failure here never stops the cards below.
  try {
    await runOrders(deps, ops(deps), now);
  } catch (err) {
    if (err instanceof LockLost) throw err;
    deps.log(`chat orders failed: ${messageOf(err)}`);
    evError(deps, "orders", err);
  }

  // Only "armed" cards trade: drafts, paused, rejected and pending_allow cards are never read here.
  const armed = await db.select().from(cards).where(eq(cards.status, "armed")).orderBy(asc(cards.createdAt));
  const pools = await recordPrices(deps, armed, now);

  const byOwner = new Map<string, CardRow[]>();
  for (const card of armed) byOwner.set(card.ownerAccountId, [...(byOwner.get(card.ownerAccountId) ?? []), card]);
  const vaultRows = byOwner.size
    ? await db.select().from(vaults).where(inArray(vaults.ownerAccountId, [...byOwner.keys()]))
    : [];
  const vaultOf = new Map(vaultRows.map((v) => [v.ownerAccountId, v]));

  let lastError: string | null = null;
  const ownersWithoutVault: string[] = [];
  let vaultsRun = 0;
  let chartersFound = 0;
  for (const [ownerId, ownerCards] of byOwner) {
    const vaultRow = vaultOf.get(ownerId);
    const skipAll = (outcome: CardEvalOutcome, vault: string | null) => {
      for (const card of ownerCards) {
        ev(deps, { kind: "card_eval", status: "skip", owner: ownerId, vault, cardId: card.id, detail: { tokenId: card.action.tokenOut, outcome } });
      }
    };
    if (!vaultRow) {
      skipAll("no_vault", null);
      ownersWithoutVault.push(ownerId);
      deps.log(`warning: ${ownerCards.length} armed card(s) of ${ownerId} skipped: no vault`);
      continue;
    }
    // The owner is moving funds from an old vault into this new one: trading now could use a half-filled vault.
    if (vaultRow.moveCalls) {
      skipAll("vault_moving", vaultRow.address);
      continue;
    }
    const ctx: VaultCtx = { vault: vaultRow.address as Address, ownerId };
    try {
      const [charterRow] = await db
        .select()
        .from(charters)
        .where(eq(charters.ownerAccountId, ownerId))
        .orderBy(desc(charters.version))
        .limit(1);
      if (!charterRow) {
        deps.log(`armed card(s) of ${ownerId} skipped: no charter`);
        skipAll("no_charter", ctx.vault);
        continue;
      }
      chartersFound++;
      // Every decision is made under a Charter already announced on HCS; announceCharters retries it next tick.
      if (charterRow.hcsSequence === null) {
        deps.log(`armed card(s) of ${ownerId} wait: charter v${charterRow.version} is not on HCS yet`);
        skipAll("charter_pending", ctx.vault);
        continue;
      }
      const budget = await gasBudget(deps, ownerId, now);
      const wallet = await readVault(deps, ctx);
      vaultsRun++;
      const charter = charterFromRow(charterRow);
      // One state per vault per tick, so two of its cards firing together share its daily cap.
      const state: AgentState = { paused: wallet.paused, spentTodayAmount: fromTinybar(wallet.spentToday) };
      // Several cards may watch one token. At most one of them makes an intent per tick, so one price move
      // never buys twice; the card with the deepest trigger is tried first.
      const acted = new Set<string>();
      for (const card of byTrigger(ownerCards)) {
        const tokenId = card.action.tokenOut;
        const pool = pools.get(tokenId);
        if (!pool) {
          ev(deps, { kind: "card_eval", status: "skip", owner: ownerId, vault: ctx.vault, cardId: card.id, detail: { tokenId, outcome: "no_price" } });
          continue;
        }
        if (acted.has(tokenId)) {
          ev(deps, { kind: "card_eval", status: "skip", owner: ownerId, vault: ctx.vault, cardId: card.id, detail: { tokenId, outcome: "token_busy" } });
          continue;
        }
        try {
          if (await runCard(deps, ctx, card, charter, pool, wallet, state, budget, now)) acted.add(tokenId);
        } catch (err) {
          if (err instanceof LockLost) throw err;
          lastError = err instanceof Error ? err.message : String(err);
          deps.log(`card ${card.id.slice(0, 8)} failed: ${lastError}`);
          evError(deps, "card", err, { owner: ownerId, vault: ctx.vault, cardId: card.id });
        }
      }
    } catch (err) {
      if (err instanceof LockLost) throw err;
      lastError = err instanceof Error ? err.message : String(err);
      deps.log(`vault ${ctx.vault} of ${ownerId} failed: ${lastError}`);
      evError(deps, "vault", err, { owner: ownerId, vault: ctx.vault });
    }
  }

  const detail = {
    configured: true,
    armedCards: armed.length,
    vaults: vaultsRun,
    ownersWithoutVault,
    hasCharter: chartersFound > 0,
    prices: Object.fromEntries([...pools].map(([id, p]) => [id, { symbol: safeTokenSymbol(p.token.symbol, id), priceHbar: p.priceHbar }])),
    lastError,
  };
  await db
    .insert(workerStatus)
    .values({ id: 1, lastTickAt: now, detail })
    .onConflictDoUpdate({ target: workerStatus.id, set: { lastTickAt: now, detail } });
  return { vaultsRead: vaultsRun, error: lastError };
}
