import { randomUUID } from "node:crypto";
import type { Client } from "@hashgraph/sdk";
import {
  createOwnerSwapSchedule,
  deleteSchedule,
  getPool,
  getScheduleExecution,
  quoteHbarToToken,
  readWallet,
  sendWalletTx,
  TX_STATUS_UNKNOWN,
  type Address,
  type PoolState,
  type TxOutcome,
  type WalletState,
} from "@alter/chain";
import {
  evaluate,
  intentHashInput,
  matchCard,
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
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne } from "drizzle-orm";
import { backingOff, refusalBackoff } from "./backoff.js";
import { revertWords } from "./revert-words.js";
import type { WorkerConfig } from "./config.js";
import { sha256, submitHcsMessage } from "./hcs.js";
import { buildIntent, expectedSlippageBps, exposurePct, fromTinybar, minOutFor, spotOut, toTinybar } from "./intent.js";
import type { TickSummary } from "./ticks.js";

const { approvals, cards, charters, decisions, intents, pricePoints, vaults, workerStatus } = schema;

const PRICE_HISTORY_HOURS = 26;

/** Everything the worker does on Hedera and the mirror node. Tests swap these out; the database stays real. */
export interface ChainOps {
  readWallet: (wallet: Address) => Promise<WalletState>;
  getPool: (tokenId: string) => Promise<PoolState>;
  quoteHbarToToken: (amountInTinybar: bigint, tokenAddress: Address) => Promise<bigint>;
  swap: (client: Client, wallet: Address, args: [Address, bigint, bigint], memo?: string) => Promise<TxOutcome>;
  createOwnerSwapSchedule: typeof createOwnerSwapSchedule;
  getScheduleExecution: typeof getScheduleExecution;
  deleteSchedule: typeof deleteSchedule;
  submitHcs: (client: Client, topicId: string, message: HcsMessage) => Promise<number>;
}

export const hederaOps: ChainOps = {
  readWallet,
  getPool,
  quoteHbarToToken,
  swap: (client, wallet, args, memo) => sendWalletTx(client, wallet, "swap", args, { memo }),
  createOwnerSwapSchedule,
  getScheduleExecution,
  deleteSchedule,
  submitHcs: submitHcsMessage,
};

export interface AgentDeps {
  db: Db;
  client: Client;
  config: WorkerConfig;
  log: (message: string) => void;
  chain?: ChainOps;
}

const ops = (deps: AgentDeps) => deps.chain ?? hederaOps;

/** The vault a card trades from and the account that owns it. */
export interface VaultCtx {
  vault: Address;
  ownerId: string;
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
    return await ops(deps).submitHcs(deps.client, deps.config.topicId, message);
  } catch (err) {
    deps.log(`HCS write failed: ${err instanceof Error ? err.message : String(err)}`);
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
    try {
      const pool = await ops(deps).getPool(tokenId);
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
async function act(deps: AgentDeps, ctx: VaultCtx, decision: Decision, intent: Intent, pool: PoolState, minOut: bigint): Promise<Acted> {
  if (decision.verdict === "ask") {
    try {
      const { scheduleId } = await ops(deps).createOwnerSwapSchedule(deps.client, {
        wallet: ctx.vault,
        ownerId: ctx.ownerId,
        tokenOut: pool.token.address,
        amountInTinybar: toTinybar(intent.amountIn),
        minAmountOut: minOut,
        memo: `alter ask ${intent.id}`,
      });
      deps.log(`asked ${ctx.ownerId}: schedule ${scheduleId}`);
      return { scheduleId };
    } catch (err) {
      deps.log(`could not create the schedule: ${err instanceof Error ? err.message : String(err)}`);
      return { scheduleId: null };
    }
  }
  if (decision.verdict !== "allow") return {};
  // The memo ties the transaction to its intent, so a trade sent before a crash can be found on the mirror node.
  const tx = await ops(deps).swap(deps.client, ctx.vault, [pool.token.address, toTinybar(intent.amountIn), minOut], `alter intent ${intent.id}`);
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

async function runCard(
  deps: AgentDeps,
  ctx: VaultCtx,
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
  if (backingOff(refusalBackoff(recent, card.conditions.minMinutesSinceLastTrade), now)) return;

  const windowStart = new Date(now.getTime() - card.conditions.windowMin * 60_000);
  const revoked = agentRevoked(wallet);
  // A revoked agent refuses once per dip: the move behind the last refusal is still inside the card's window.
  const [newest] = recent;
  if (revoked && newest?.verdict === "refuse" && newest.failedCheck === "paused" && newest.createdAt >= windowStart) return;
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
  if (!matchCard(coreCard, market, cardState)) return;

  // The card matched: build the intent from a live quote, then let the pure policy engine decide.
  const spot = spotOut(card.action.sizeAmount, pool.priceHbar, pool.token.decimals);
  const quoted = await ops(deps).quoteHbarToToken(toTinybar(card.action.sizeAmount), pool.token.address);
  const intent = buildIntent({
    id: randomUUID(),
    card: coreCard,
    tokenSymbol: safeTokenSymbol(pool.token.symbol, tokenId),
    market,
    agent: cardState,
    slippageBps: expectedSlippageBps(spot, quoted),
  });
  // No trade and no ask while revoked: an ownerSwap schedule needs no agent role, so the vault alone would not stop it.
  const decision = revoked ? refusedRevoked(evaluate(intent, charter, { ...state, paused: true })) : evaluate(intent, charter, state);
  const minOut = minOutFor(spot, charter.maxSlippageBps);
  deps.log(`card ${card.id.slice(0, 8)} matched -> ${decision.verdict}${decision.failedCheck ? ` (${decision.failedCheck})` : ""}`);

  // Stored before anything is sent: after a crash this intent, still without a decision, keeps the card in cooldown.
  const intentHash = sha256(intentHashInput(intent));
  await db.insert(intents).values({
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

  let acted: Acted = {};
  let explanation = decision.explanation;
  try {
    acted = await act(deps, ctx, decision, intent, pool, minOut);
  } catch (err) {
    explanation += ` The trade could not be sent: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (acted.tx?.ok) {
    state.spentTodayAmount += intent.amountIn;
    deps.log(`traded ${intent.amountIn} HBAR -> ${safeTokenSymbol(pool.token.symbol, tokenId)} from ${ctx.vault}: ${acted.tx.txId}`);
  } else if (acted.tx?.status === TX_STATUS_UNKNOWN) {
    // It may have gone through: count it against today's spend and keep its txId so it can be checked.
    state.spentTodayAmount += intent.amountIn;
    explanation += ` The trade was sent as ${acted.tx.txId}, but its result could not be read in time, so it may or may not have gone through.`;
    deps.log(`trade ${acted.tx.txId} from ${ctx.vault} sent but unconfirmed: ${acted.tx.error ?? "no receipt"}`);
  } else if (acted.tx) {
    explanation += ` ${revertWords(acted.tx.revert, acted.tx.status)}`;
  }

  const message: HcsDecisionMessage = {
    v: 1,
    type: "decision",
    agent: deps.config.agentId,
    owner: ctx.ownerId,
    vault: ctx.vault,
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
        if (closed.length) deps.log(`schedule ${a.scheduleId ?? "(none)"} ${run.gone} after it was signed; the ask is closed`);
        continue;
      }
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
      const run = await ops(deps).getScheduleExecution(a.scheduleId);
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
    if (!approved && approval.scheduleId && !gone) {
      // Withdraw the proposal so it can never be signed later.
      await ops(deps).deleteSchedule(deps.client, approval.scheduleId).catch((err) =>
        deps.log(`could not delete schedule ${approval.scheduleId}: ${err instanceof Error ? err.message : String(err)}`),
      );
    }

    const now = new Date();
    const hcsSequence = await logToHcs(deps, {
      v: 1,
      type: "decision",
      agent: deps.config.agentId,
      owner: approval.ownerAccountId,
      ...(vault ? { vault } : {}),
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
  }
}

/** Advisory lock key held for the length of a tick, so only one worker trades at a time. */
export const TICK_LOCK_KEY = 0x414c5452;

/**
 * One pass of the agent loop, run by one worker at a time: a second worker (a rolling
 * deploy, a stray replica) that finds the lock taken skips its tick.
 */
export async function tick(deps: AgentDeps): Promise<TickSummary> {
  const conn = await deps.db.$client.connect();
  let broken: Error | undefined;
  try {
    const { rows } = await conn.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [TICK_LOCK_KEY]);
    if (!rows[0]?.locked) {
      deps.log("another worker is running a tick; skipped");
      return { vaultsRead: 0, skipped: true };
    }
    try {
      return await runTick(deps);
    } finally {
      await conn.query("select pg_advisory_unlock($1)", [TICK_LOCK_KEY]).catch((err: Error) => {
        broken = err;
      });
    }
  } finally {
    // A connection that could not unlock is dropped, which frees the lock.
    conn.release(broken);
  }
}

/** Every owner with an armed card is run against its own vault and Charter. */
async function runTick(deps: AgentDeps): Promise<TickSummary> {
  const { db } = deps;
  const now = new Date();

  await announceCharters(deps);
  await syncSignedSchedules(deps);
  await logOwnerAnswers(deps);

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
    if (!vaultRow) {
      ownersWithoutVault.push(ownerId);
      deps.log(`warning: ${ownerCards.length} armed card(s) of ${ownerId} skipped: no vault`);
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
        continue;
      }
      chartersFound++;
      const wallet = await ops(deps).readWallet(ctx.vault);
      vaultsRun++;
      const charter = charterFromRow(charterRow);
      // One state per vault per tick, so two of its cards firing together share its daily cap.
      const state: AgentState = { paused: wallet.paused, spentTodayAmount: fromTinybar(wallet.spentToday) };
      for (const card of ownerCards) {
        const pool = pools.get(card.action.tokenOut);
        if (!pool) continue;
        try {
          await runCard(deps, ctx, card, charter, pool, wallet, state, now);
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          deps.log(`card ${card.id.slice(0, 8)} failed: ${lastError}`);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      deps.log(`vault ${ctx.vault} of ${ownerId} failed: ${lastError}`);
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
