import { createHash, randomUUID } from "node:crypto";
import {
  getPool,
  getTransactionResult,
  publicClient,
  quoteEthToToken,
  quoteTokenToEth,
  readWallet,
  SELLING_VAULT_VERSION,
  sendWalletTx,
  TX_STATUS_UNKNOWN,
  vaultVersion,
  walletAbi,
  type Address,
  type makeWalletClient,
  type PoolState,
  type TxOutcome,
  type VaultEventStore,
  type WalletState,
} from "@alter/chain";
import {
  AGENT_FEE_ETH,
  APPROVAL_LIFE_MS,
  BASE_TOKEN,
  CARD_MIN_SIZE_ETH,
  checkCard,
  errorCategory,
  priceChangePct,
  evaluate,
  intentHashInput,
  matchCard,
  sameTokenId,
  type AgentEventDetail,
  type AgentState,
  type Card,
  type CardAgentState,
  type CardEvalOutcome,
  type MarketState,
  type Charter,
  type Decision,
  type Intent,
  safeTokenSymbol,
} from "@alter/core";
import { createDbVaultEventStore, schema, type Db } from "@alter/db";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { backingOff, inTradeGap, refusalBackoff, TRADED_STATUSES } from "./backoff.js";
import { runOrders } from "./orders.js";
import { revertWords } from "./revert-words.js";
import { GAS_CAP_EXPLANATION, REVOKED_DETAIL } from "./refusal-words.js";
import { coachDue, refreshCoach, startOfUtcDay } from "./coach.js";
import { DEFAULT_MAX_GAS_ETH_PER_OWNER_DAY, type WorkerConfig } from "./config.js";
import { buildIntent, ethToWei, expectedSlippageBps, exposurePct, minOutFor, sellUnits, spotEthOut, spotOut, weiToEth } from "./intent.js";
import type { TickSummary } from "./ticks.js";
import { pruneEvents, since, Trace, type TraceEvent } from "./trace.js";

export { AGENT_FEE_ETH };

/** The agent's viem wallet client (makeWalletClient(AGENT_KEY)). */
export type AgentWalletClient = ReturnType<typeof makeWalletClient>;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const { approvals, cards, charters, decisions, intents, pricePoints, vaults, workerStatus } = schema;

const PRICE_HISTORY_HOURS = 26;
/** A gas estimate is sent with 20% on top, in percent. */
const GAS_ESTIMATE_PCT = 120n;

/** How a vault's logs are read: new blocks only (from the store), and nothing before the vault's deploy block. */
export interface VaultReadOpts {
  store: VaultEventStore;
  fromBlock?: bigint;
}

const stores = new WeakMap<Db, VaultEventStore>();
/** The vault event store of this database, built once. */
export function eventStoreOf(deps: { db: Db; eventStore?: VaultEventStore }): VaultEventStore {
  if (deps.eventStore) return deps.eventStore;
  let s = stores.get(deps.db);
  if (!s) stores.set(deps.db, (s = createDbVaultEventStore(deps.db) as unknown as VaultEventStore));
  return s;
}

/** The read options for one vault row. */
export const vaultReadOpts = (deps: { db: Db; eventStore?: VaultEventStore }, vault: { deployBlock?: bigint | null }): VaultReadOpts => ({
  store: eventStoreOf(deps),
  fromBlock: vault.deployBlock ?? undefined,
});

/** Everything the worker does on Base. Tests swap these out; the database stays real. */
export interface ChainOps {
  readWallet: (wallet: Address, opts?: VaultReadOpts) => Promise<WalletState>;
  getPool: (tokenId: string) => Promise<PoolState>;
  quoteEthToToken: (amountInWei: bigint, tokenAddress: Address) => Promise<bigint>;
  quoteTokenToEth: (amountIn: bigint, tokenAddress: Address) => Promise<bigint>;
  /** swap(token, wei in, least tokens back) from the agent's account. */
  swap: (client: AgentWalletClient, wallet: Address, args: [Address, bigint, bigint]) => Promise<TxOutcome>;
  /** sell(token, token units, least wei back) on a version 2 vault. */
  sell: (client: AgentWalletClient, wallet: Address, args: [Address, bigint, bigint]) => Promise<TxOutcome>;
  vaultVersion: (wallet: Address) => Promise<number>;
  getTransactionResult: typeof getTransactionResult;
}

/** The gas to send with a call: the node's estimate plus 20%. Undefined when the estimate fails; the send then reports the revert itself. */
async function gasFor(client: AgentWalletClient, vault: Address, fn: string, args: unknown[]): Promise<bigint | undefined> {
  try {
    const rpc = publicClient() as unknown as { estimateContractGas: (a: object) => Promise<bigint> };
    const estimate = await rpc.estimateContractGas({ address: vault, abi: walletAbi, functionName: fn, args, account: client.account!.address });
    return (estimate * GAS_ESTIMATE_PCT) / 100n;
  } catch {
    return undefined;
  }
}

export const baseOps: ChainOps = {
  readWallet,
  getPool,
  quoteEthToToken,
  quoteTokenToEth,
  swap: async (client, wallet, args) => sendWalletTx(client, wallet, "swap", args, { gas: await gasFor(client, wallet, "swap", args) }),
  sell: async (client, wallet, args) => sendWalletTx(client, wallet, "sell", args, { gas: await gasFor(client, wallet, "sell", args) }),
  vaultVersion,
  getTransactionResult,
};

export interface AgentDeps {
  db: Db;
  /** The agent's wallet client; signs the vault calls the agent sends. */
  walletClient: AgentWalletClient;
  /** Where vault events are kept between ticks; default: the database. */
  eventStore?: VaultEventStore;
  config: WorkerConfig;
  log: (message: string) => void;
  chain?: ChainOps;
  /** Throws LockLost when this worker no longer holds the tick lock. Called before anything is sent to Base. */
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

const ops = (deps: AgentDeps) => deps.chain ?? baseOps;

/** This worker lost the tick lock (its connection dropped): another worker may be trading, so the tick stops. */
export class LockLost extends Error {}

const fence = async (deps: AgentDeps) => deps.fence?.();

/** The vault a card trades from and the account that owns it. */
export interface VaultCtx {
  vault: Address;
  ownerId: string;
  /** The block the vault was created in; its logs are never read from before it. */
  deployBlock?: bigint | null;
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
        detail: { tokenId, symbol: safeTokenSymbol(pool.token.symbol, tokenId), priceEth: pool.priceEth, pool: pool.pair },
      });
      await deps.db.insert(pricePoints).values({
        tokenId,
        price: pool.priceEth,
        reserveEth: pool.reserveEth.toString(),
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
}

/**
 * allow: trade through the vault contract.
 * ask: nothing is sent; the proposal is stored as an approvals row and the owner answers it in the web app.
 * refuse: do nothing.
 * `amountIn` is what goes into the vault call: wei for a buy, token units for a sell.
 * `minOut` is the least back: tokens for a buy, wei for a sell.
 */
async function act(deps: AgentDeps, ctx: VaultCtx, decision: Decision, intent: Intent, pool: PoolState, amountIn: bigint, minOut: bigint): Promise<Acted> {
  const scope = { owner: ctx.ownerId, vault: ctx.vault, cardId: intent.cardId };
  const sell = intent.side === "sell";
  if (decision.verdict !== "allow") return {};
  await fence(deps);
  const started = performance.now();
  const swapEvent = (status: "ok" | "skip" | "fail", txId: string | null, txStatus: string | null, error?: string) =>
    ev(deps, {
      kind: "swap_sent",
      status,
      ...scope,
      ms: since(started),
      detail: { intentId: intent.id, txId, txStatus, amountEth: intent.amountIn, ...(error ? { error, category: errorCategory(`swap ${error}`) } : {}) },
    });
  let tx: TxOutcome;
  try {
    const send = sell ? ops(deps).sell : ops(deps).swap;
    tx = await send(deps.walletClient, ctx.vault, [pool.token.address, amountIn, minOut]);
  } catch (err) {
    swapEvent("fail", null, null, messageOf(err).slice(0, 300));
    throw err;
  }
  // skip: sent, but its result is not known yet; reconcile settles it later.
  swapEvent(tx.ok ? "ok" : tx.status === TX_STATUS_UNKNOWN ? "skip" : "fail", tx.txId || null, tx.status ?? null, tx.ok ? undefined : (tx.revert ?? tx.error));
  return { tx };
}


const ZERO_ADDRESS = /^0x0{40}$/i;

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
  // so a banned token or a revoked agent key does not cost an intent and a decision every cooldown.
  // Only decisions since the card last changed count: a card the owner fixed (say, a coach resize) starts fresh.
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
    .where(and(eq(intents.cardId, card.id), eq(decisions.event, "evaluated"), gte(decisions.createdAt, card.updatedAt)))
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

  const held = wallet.tokens.find((t) => sameTokenId(t.tokenId, tokenId))?.balance ?? 0n;
  const market = { now: now.toISOString(), prices: history.map((p) => ({ at: p.at.toISOString(), price: p.price })) };
  const cardState = {
    lastTradeAt: last ? last.createdAt.toISOString() : null,
    exposurePct: exposurePct(wallet.balance, held, pool.priceEth, pool.token.decimals),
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
  let sale: { eth: number; tokens: number } | undefined;
  if (action.side === "sell") {
    // Only a vault that can sell is asked to: one from before selling existed has no sell().
    if ((await sellingVault(deps, ctx)) === false) return skip("vault_cannot_sell");
    amountIn = sellUnits(held, action.sellPct);
    spot = spotEthOut(amountIn, pool.priceEth, pool.token.decimals);
    // A sale too small to be worth the agent's gas is not made; the floor is the one buy cards have.
    if (amountIn <= 0n || weiToEth(spot) < CARD_MIN_SIZE_ETH) return skip("too_small");
    quoted = await ops(deps).quoteTokenToEth(amountIn, pool.token.address);
    sale = { eth: weiToEth(quoted), tokens: Number(amountIn) / 10 ** pool.token.decimals };
  } else {
    amountIn = ethToWei(action.sizeAmount);
    spot = spotOut(action.sizeAmount, pool.priceEth, pool.token.decimals);
    quoted = await ops(deps).quoteEthToToken(amountIn, pool.token.address);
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
  // No trade and no ask while revoked: an owner-approved ownerSwap needs no agent role, so the vault alone would not stop it.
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
    detail: { verdict: decision.verdict, rule: decision.failedCheck ?? null, intentId: intent.id, tokenId, amountEth: intent.amountIn },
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
        ? `sold ${intent.tokenAmount} ${sym} -> ~${intent.amountIn} ETH from ${ctx.vault}: ${acted.tx.txId}`
        : `traded ${intent.amountIn} ETH -> ${sym} from ${ctx.vault}: ${acted.tx.txId}`,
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
    txId: acted.tx?.txId || null,
    txStatus: acted.tx?.status ?? null,
    createdAt: now,
  };
  await db.transaction(async (tx) => {
    await tx.insert(decisions).values(row);
    // An ask waits for the owner to approve it in the web app, which sends the trade from the owner's wallet.
    if (decision.verdict === "ask") {
      await tx.insert(approvals).values({
        ownerAccountId: ctx.ownerId,
        intentId: intent.id,
        minAmountOut: minOut.toString(),
        expiresAt: new Date(now.getTime() + APPROVAL_LIFE_MS),
      });
    }
  });
  return true;
}


/** A reconcile step of one owner's ask or trade. */
function reconciled(deps: AgentDeps, owner: string, detail: AgentEventDetail<"reconcile">, scope: { vault?: string | null; cardId?: string | null } = {}) {
  ev(deps, { kind: "reconcile", status: "ok", owner, ...scope, detail });
}

const RECONCILE_BATCH = 10;

/** Status stored when a trade never reached the network: the node has no receipt for it long after it was sent. */
export const TX_STATUS_NOT_FOUND = "NOT_FOUND";
/** A sent transaction with no receipt this long after it was sent (or approved) is counted as not having run. */
export const NOT_FOUND_AFTER_MS = 15 * 60_000;
/** An intent with no decision this old was left by a worker that stopped mid-trade. */
export const ORPHAN_MIN_AGE_MS = 2 * 60_000;
/** Orphans are written up for this long after they were made. */
export const ORPHAN_MAX_AGE_MS = 60 * 60_000;
/** Start of the note on an ask that ran out of time (status "rejected"). */
export const ASK_EXPIRED_NOTE = `Expired: not approved within ${APPROVAL_LIFE_MS / 60_000} minutes`;

/** Receipt statuses are stored lowercase ("success" / "reverted"); anything else is kept as it is. */
const normStatus = (s: string | null): string | null => (s !== null && /^(success|reverted)$/i.test(s) ? s.toLowerCase() : s);

/** Pending asks past their expiry can no longer be approved: close them as rejected, with a note that says why. */
async function expireAsks(deps: AgentDeps, now: Date): Promise<void> {
  const due = await deps.db
    .select()
    .from(approvals)
    .where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, now)))
    .orderBy(asc(approvals.createdAt))
    .limit(RECONCILE_BATCH);
  for (const a of due) {
    const closed = await deps.db
      .update(approvals)
      .set({ status: "rejected", note: ASK_EXPIRED_NOTE, decidedAt: now })
      .where(and(eq(approvals.id, a.id), eq(approvals.status, "pending")))
      .returning({ id: approvals.id });
    if (!closed.length) continue; // the owner answered in the meantime
    deps.log(`ask ${a.id.slice(0, 8)} of ${a.ownerAccountId} expired without an answer`);
    reconciled(deps, a.ownerAccountId, { what: "ask_expired", approvalId: a.id, intentId: a.intentId });
  }
}

/**
 * The owner approves in the web app, which sends the transaction from the owner's wallet and records its hash.
 * For every approved ask whose result is not recorded yet, read the receipt and store how the transaction ended.
 */
async function settleApprovals(deps: AgentDeps, now: Date): Promise<void> {
  const open = await deps.db
    .select()
    .from(approvals)
    .where(and(eq(approvals.status, "approved"), sql`(${approvals.txStatus} is null or ${approvals.txStatus} = ${TX_STATUS_UNKNOWN})`))
    .orderBy(asc(approvals.createdAt))
    .limit(RECONCILE_BATCH);
  for (const a of open) {
    const since0 = (a.decidedAt ?? a.createdAt).getTime();
    const give_up = now.getTime() - since0 > NOT_FOUND_AFTER_MS;
    let status: string | null = null;
    if (a.txId) {
      try {
        status = (await ops(deps).getTransactionResult(a.txId))?.status ?? null;
      } catch (err) {
        deps.log(`could not read approval transaction ${a.txId}: ${messageOf(err)}`);
        evError(deps, "approval_read", err, { owner: a.ownerAccountId });
        continue;
      }
    }
    // Wait for the receipt; with no hash or no receipt long after the approval, nothing ran.
    if (status === null && !give_up) continue;
    status ??= TX_STATUS_NOT_FOUND;
    await deps.db.update(approvals).set({ txStatus: status }).where(and(eq(approvals.id, a.id), eq(approvals.status, "approved")));
    deps.log(`approval ${a.id.slice(0, 8)} settled: ${status}`);
    reconciled(deps, a.ownerAccountId, { what: status === TX_STATUS_NOT_FOUND ? "ask_closed" : "ask_executed", approvalId: a.id, intentId: a.intentId, txId: a.txId, txStatus: status });
  }
}

/**
 * Write the owner's answers to asks into the log: one new `decisions` row each, never an edit of the old one.
 * The verdict stays "ask"; `event` says what the owner did.
 */
async function logOwnerAnswers(deps: AgentDeps): Promise<void> {
  const { db } = deps;
  const rows = await db
    .select({ approval: approvals, intent: intents, vault: vaults.address })
    .from(approvals)
    .innerJoin(intents, eq(approvals.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .leftJoin(vaults, eq(vaults.ownerAccountId, approvals.ownerAccountId))
    .where(and(isNull(approvals.loggedAt), ne(approvals.status, "pending")))
    .orderBy(asc(approvals.createdAt));

  for (const { approval, intent, vault } of rows) {
    // An approval is logged only once its transaction has a result.
    if (approval.status === "approved" && (approval.txStatus === null || approval.txStatus === TX_STATUS_UNKNOWN)) continue;
    const [asked] = await db
      .select()
      .from(decisions)
      .where(and(eq(decisions.intentId, intent.id), eq(decisions.event, "evaluated")))
      .limit(1);
    if (!asked) continue;

    const approved = approval.status === "approved";
    const txStatus = normStatus(approval.txStatus);
    const expired = !approved && (approval.note ?? "").startsWith(ASK_EXPIRED_NOTE);
    const what = "the trade the agent proposed above your per-trade limit";
    const explanation = approved
      ? txStatus === "success"
        ? `You approved ${what}, and it went through.`
        : txStatus === TX_STATUS_NOT_FOUND
          ? `You approved ${what}, but no transaction reached Base, so nothing was traded.`
          : `You approved ${what}, but it failed on-chain and nothing was traded (${txStatus}).`
      : expired
        ? `The ${what.replace("the trade ", "trade ")} expired: you did not approve it within ${APPROVAL_LIFE_MS / 60_000} minutes. Nothing was traded.`
        : `You turned down ${what}. Nothing was traded.${approval.note ? ` Note: ${approval.note}` : ""}`;

    const now = new Date();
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
        txStatus,
        createdAt: now,
      });
      await tx.update(approvals).set({ loggedAt: now }).where(eq(approvals.id, approval.id));
    });
    deps.log(`owner ${approval.status} ask ${approval.id.slice(0, 8)}; logged`);
    reconciled(
      deps,
      approval.ownerAccountId,
      { what: "ask_closed", approvalId: approval.id, intentId: intent.id, txId: approval.txId, txStatus },
      { vault, cardId: intent.cardId },
    );
  }
}

function settledWords(txId: string, status: string): string {
  if (status === "success") return `The trade sent as ${txId} went through.`;
  if (status === TX_STATUS_NOT_FOUND) return `The trade sent as ${txId} never reached Base, so nothing was traded.`;
  return `The trade sent as ${txId} did not go through. ${revertWords(undefined, status)}`;
}

/**
 * Settle trades whose result was never read: an UNKNOWN trade gets a "settled" row with its real status
 * (from its receipt), and an intent a crashed worker left without a decision gets a decision that says so.
 */
async function reconcileTrades(deps: AgentDeps, now: Date): Promise<void> {
  const { db } = deps;
  const unknown = await db
    .select({ d: decisions, intent: intents, owner: cards.ownerAccountId, vault: vaults.address })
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
  for (const { d, intent, owner, vault } of unknown) {
    const txId = d.txId!;
    let status: string;
    try {
      const found = await ops(deps).getTransactionResult(txId);
      if (found) status = found.status;
      else if (now.getTime() - d.createdAt.getTime() > NOT_FOUND_AFTER_MS) status = TX_STATUS_NOT_FOUND;
      else continue;
    } catch (err) {
      deps.log(`could not read trade ${txId}: ${messageOf(err)}`);
      evError(deps, "trade_read", err, { owner, vault, cardId: intent.cardId });
      continue;
    }
    await db.insert(decisions).values({
      intentId: d.intentId,
      event: "settled",
      verdict: d.verdict,
      checks: d.checks,
      failedCheck: d.failedCheck,
      charterHash: d.charterHash,
      explanation: settledWords(txId, status),
      txId,
      txStatus: status,
      createdAt: now,
    });
    deps.log(`trade ${txId} settled: ${status}`);
    reconciled(deps, owner, { what: "trade_settled", intentId: d.intentId, txId, txStatus: status }, { vault, cardId: intent.cardId });
  }

  // An intent with no decision: the worker stopped between making it and storing the decision. With no hash there is
  // no receipt to look up, so it is written up as not traded; it keeps its card in cooldown either way.
  const orphans = await db
    .select({ intent: intents, owner: cards.ownerAccountId, vault: vaults.address })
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
  for (const { intent, owner, vault } of orphans) {
    const [charter] = await db
      .select({ hash: charters.hash })
      .from(charters)
      .where(and(eq(charters.ownerAccountId, owner), lte(charters.createdAt, intent.createdAt)))
      .orderBy(desc(charters.version))
      .limit(1);
    if (!charter) {
      deps.log(`intent ${intent.id.slice(0, 8)} has no decision and no Charter was in force; not logged`);
      continue;
    }
    await db.insert(decisions).values({
      intentId: intent.id,
      event: "evaluated",
      verdict: "refuse",
      checks: [],
      failedCheck: null,
      charterHash: charter.hash,
      explanation: "Alter's worker stopped before it stored the decision for this trade, and no transaction hash was recorded, so it is counted as not traded.",
      txId: null,
      txStatus: TX_STATUS_NOT_FOUND,
      createdAt: now,
    });
    deps.log(`intent ${intent.id.slice(0, 8)} had no decision; recorded as not traded`);
    reconciled(deps, owner, { what: "orphan_recovered", intentId: intent.id, txId: null, txStatus: TX_STATUS_NOT_FOUND }, { vault, cardId: intent.cardId });
  }
}



/** The agent's fee spend for one owner in one UTC day, and whether the one refusal it causes was already made. */
export interface GasBudget {
  capped: boolean;
  refused: boolean;
}



/** Estimated ETH the agent spent on fees for this owner since the start of the UTC day. */
export async function agentFeesToday(db: Db, owner: string, now: Date): Promise<number> {
  const [r] = await db
    .select({
      swaps: sql<number>`count(*) filter (where ${decisions.event} = 'evaluated' and ${decisions.txId} is not null)`.mapWith(Number),
    })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(eq(cards.ownerAccountId, owner), gte(decisions.createdAt, startOfUtcDay(now))));
  if (!r) return 0;
  return r.swaps * AGENT_FEE_ETH.swap;
}

async function gasBudget(deps: AgentDeps, owner: string, now: Date): Promise<GasBudget> {
  const cap = deps.config.maxGasEthPerOwnerDay ?? DEFAULT_MAX_GAS_ETH_PER_OWNER_DAY;
  if ((await agentFeesToday(deps.db, owner, now)) < cap) return { capped: false, refused: false };
  const [already] = await deps.db
    .select({ id: decisions.id })
    .from(decisions)
    .innerJoin(intents, eq(decisions.intentId, intents.id))
    .innerJoin(cards, eq(intents.cardId, cards.id))
    .where(and(eq(cards.ownerAccountId, owner), eq(decisions.explanation, GAS_CAP_EXPLANATION), gte(decisions.createdAt, startOfUtcDay(now))))
    .limit(1);
  if (!already) deps.log(`${owner} is over the agent fee allowance of ${cap} ETH today; refusing once`);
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

/** Read the owner's vault, with a vault_read step either way. */
async function readVault(deps: AgentDeps, ctx: VaultCtx): Promise<WalletState> {
  const scope = { owner: ctx.ownerId, vault: ctx.vault };
  const started = performance.now();
  try {
    const w = await ops(deps).readWallet(ctx.vault, vaultReadOpts(deps, ctx));
    ev(deps, {
      kind: "vault_read",
      status: "ok",
      ...scope,
      ms: since(started),
      detail: {
        vault: ctx.vault,
        balanceEth: weiToEth(w.balance),
        tokens: w.tokens.map((t) => ({ tokenId: t.tokenId, balance: t.balance.toString() })),
        paused: w.paused,
        agentSet: !agentRevoked(w),
        spentTodayEth: weiToEth(w.spentToday),
        perTradeLimitEth: weiToEth(w.perTradeLimit),
        dailyCapEth: weiToEth(w.dailyCap),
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

const refusalsTraced = (deps: AgentDeps) => deps.trace?.count("decision", (d) => d.verdict === "refuse") ?? 0;

/** Every owner with an armed card is run against its own vault and Charter. */
async function runTick(deps: AgentDeps): Promise<TickSummary> {
  const { db } = deps;
  const now = new Date();

  await settleApprovals(deps, now);
  await expireAsks(deps, now);
  await logOwnerAnswers(deps);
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
    const ctx: VaultCtx = { vault: vaultRow.address as Address, ownerId, deployBlock: vaultRow.deployBlock };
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
      const budget = await gasBudget(deps, ownerId, now);
      const wallet = await readVault(deps, ctx);
      vaultsRun++;
      const charter = charterFromRow(charterRow);
      // One state per vault per tick, so two of its cards firing together share its daily cap.
      const state: AgentState = { paused: wallet.paused, spentTodayAmount: weiToEth(wallet.spentToday) };
      // Several cards may watch one token. At most one of them makes an intent per tick, so one price move
      // never buys twice; the card with the deepest trigger is tried first.
      const acted = new Set<string>();
      const refusedBefore = refusalsTraced(deps);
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
      // The coach looks again right after a refusal, otherwise every 10 minutes. It never stops the tick.
      if (coachDue(ownerId, now, refusalsTraced(deps) > refusedBefore)) {
        await refreshCoach(db, { ownerId, charter, spentTodayEth: state.spentTodayAmount, agent: { paused: wallet.paused, revoked: agentRevoked(wallet) }, pools, now }).catch((err) => deps.log(`coach for ${ownerId} failed: ${messageOf(err)}`));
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
    prices: Object.fromEntries([...pools].map(([id, p]) => [id, { symbol: safeTokenSymbol(p.token.symbol, id), priceEth: p.priceEth }])),
    lastError,
  };
  await db
    .insert(workerStatus)
    .values({ id: 1, lastTickAt: now, detail })
    .onConflictDoUpdate({ target: workerStatus.id, set: { lastTickAt: now, detail } });
  return { vaultsRead: vaultsRun, error: lastError };
}

/**
 * Whether a one-shot card (`cards.once`, Watch) pauses after this decision: an ask, or a sent trade that did not
 * revert. A revert or a Charter refusal leaves it armed. STUB (stage 3, docs/watch/contract.md §3): stage 6
 * implements it and calls it inside the decision transaction.
 */
export function pausesOnceCard(_o: { verdict: "allow" | "ask" | "refuse"; txId: string | null; txStatus: "success" | "reverted" | "UNKNOWN" | null }): boolean {
  throw new Error("not implemented: pausesOnceCard");
}
