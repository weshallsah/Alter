import type { AgentEventKind, AgentEventStatus, Call, CardAction, CardConditions, CardEvidence, Check, CoachFinding, DecisionEventName, Habit, SuggestionEvidence } from "@alter/core";
import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** An amount of ETH (the wallet's base token), as whole ETH. numeric(20,8) holds 1e-8 ETH; on chain it is wei. */
const amount = (name: string) => numeric(name, { precision: 20, scale: 8, mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** "pending_allow": armed by the owner, waiting for the browser-signed setTokenAllowed to show on chain. */
export const cardStatus = pgEnum("card_status", ["draft", "armed", "paused", "rejected", "pending_allow"]);
export const verdict = pgEnum("verdict", ["allow", "ask", "refuse"]);
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected"]);
export const proposalStatus = pgEnum("proposal_status", ["pending", "accepted", "declined"]);

/** One AlterVault per owner, deployed by the api (DEPLOYER_KEY, else the agent key). */
export const vaults = pgTable("vaults", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerAccountId: text("owner_account_id").notNull().unique(),
  /** The owner's EVM address (lowercase); the vault's on-chain owner. */
  ownerEvm: text("owner_evm").notNull(),
  contractId: text("contract_id").notNull(),
  address: text("address").notNull(),
  deployTx: text("deploy_tx").notNull(),
  /** The block the vault was created in; log scans never start earlier. Null on rows saved before it was recorded. */
  deployBlock: bigint("deploy_block", { mode: "bigint" }),
  createdAt: createdAt(),
  /** The vault this one replaced (one made before selling existed), kept so the owner can move funds out of it. */
  previousContractId: text("previous_contract_id"),
  previousAddress: text("previous_address"),
  /** The calls that move ETH and tokens from the previous vault into this one; null once the owner is done. */
  moveCalls: jsonb("move_calls").$type<Call[]>(),
}, (t) => [uniqueIndex("vaults_owner_evm_unique").on(t.ownerEvm)]);

/** How far each vault's events have been read: the last block already scanned. */
export const vaultScans = pgTable("vault_scans", {
  vault: text("vault").primaryKey(),
  lastBlock: bigint("last_block", { mode: "bigint" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A vault's Swapped, Sold and TokenAllowedSet events as read from the chain. `args` holds bigints as decimal strings. */
export const vaultEvents = pgTable(
  "vault_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    vault: text("vault").notNull(),
    blockNumber: bigint("block_number", { mode: "bigint" }).notNull(),
    logIndex: integer("log_index").notNull(),
    txHash: text("tx_hash").notNull(),
    kind: text("kind", { enum: ["swapped", "sold", "allowed"] }).notNull(),
    args: jsonb("args").$type<Record<string, string | boolean>>().notNull(),
  },
  (t) => [uniqueIndex("vault_events_position").on(t.vault, t.blockNumber, t.logIndex)],
);

/** A signed-in wallet. The cookie carries a random id plus an HMAC of it; this table keeps only sha256(id). */
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Single-use sign-in challenges. */
export const authNonces = pgTable("auth_nonces", {
  nonce: text("nonce").primaryKey(),
  accountId: text("account_id").notNull(),
  /** Written into the signed message, so verify can rebuild it exactly. */
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** One row per charter version per owner. A new version is a new row; old rows are kept. */
export const charters = pgTable("charters", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerAccountId: text("owner_account_id").notNull(),
  version: integer("version").notNull(),
  hash: text("hash").notNull(),
  statement: text("statement").notNull(),
  allowedTokens: text("allowed_tokens").array().notNull(),
  bannedTokens: text("banned_tokens").array().notNull(),
  maxTradeAmount: amount("max_trade_amount").notNull(),
  dailyCapAmount: amount("daily_cap_amount").notNull(),
  maxSlippageBps: integer("max_slippage_bps").notNull(),
  createdAt: createdAt(),
}, (t) => [unique("charters_owner_version_unique").on(t.ownerAccountId, t.version)]);

export const cards = pgTable("cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerAccountId: text("owner_account_id").notNull(),
  sourceText: text("source_text").notNull(),
  conditions: jsonb("conditions").$type<CardConditions>().notNull(),
  action: jsonb("action").$type<CardAction>().notNull(),
  status: cardStatus("status").notNull().default("draft"),
  /** The habit this card was drafted from, as found in the owner's history. Null for cards made another way. */
  habit: jsonb("habit").$type<Habit>(),
  /** sha256 of the habit and its evidence trades; kept with every decision of this card. */
  evidenceHash: text("evidence_hash"),
  /** True when the habit came from seeded demo history. */
  seeded: boolean("seeded").notNull().default(false),
  /** Supporting trades, their window and the backtest of the card as armed. Null for chat-taught cards and older habit cards. */
  evidence: jsonb("evidence").$type<CardEvidence>(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Several armed cards may share a token; the api caps how many are armed and the worker lets one buy per move.
  index("cards_owner_armed_token")
    .on(t.ownerAccountId, sql`(${t.action}->>'tokenOut')`)
    .where(sql`${t.status} = 'armed'`),
]);

export const intents = pgTable("intents", {
  id: uuid("id").primaryKey().defaultRandom(),
  cardId: uuid("card_id")
    .notNull()
    .references(() => cards.id),
  tokenIn: text("token_in").notNull(),
  tokenOut: text("token_out").notNull(),
  tokenOutSymbol: text("token_out_symbol"),
  /** "sell" for a sale of tokenOut for ETH; null for a buy (every intent made before selling existed). */
  side: text("side").$type<"sell">(),
  /** ETH spent (buy), or expected to arrive (sell). */
  amountIn: amount("amount_in").notNull(),
  /** A sale's size in whole tokens; null for a buy. */
  tokenAmount: amount("token_amount"),
  expectedSlippageBps: integer("expected_slippage_bps").notNull(),
  /** sha256 of the canonical intent, as recorded with the decision. */
  hash: text("hash").notNull(),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

/**
 * Append-only. The first migration installs triggers that reject UPDATE, DELETE
 * and TRUNCATE on this table. A later event for the same intent (the owner
 * approving or rejecting an "ask") is a new row.
 */
export const decisions = pgTable("decisions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  intentId: uuid("intent_id")
    .notNull()
    .references(() => intents.id),
  /**
   * "evaluated" for the agent's own decision; "approved" / "rejected" for the owner's answer to an ask;
   * "settled" for the result, read later from the transaction receipt, of a trade stored with txStatus UNKNOWN.
   */
  event: text("event").$type<DecisionEventName>().notNull().default("evaluated"),
  verdict: verdict("verdict").notNull(),
  checks: jsonb("checks").$type<Check[]>().notNull(),
  failedCheck: text("failed_check"),
  charterHash: text("charter_hash").notNull(),
  explanation: text("explanation").notNull(),
  /** Transaction hash of the trade, if one was sent. */
  txId: text("tx_id"),
  /** Receipt status of that transaction, "success", "reverted" or "UNKNOWN". */
  txStatus: text("tx_status"),
  createdAt: createdAt(),
});

/** The owner's answer to a decision whose verdict was "ask". */
export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Copied from the card, so the owner's inbox needs no join. */
  ownerAccountId: text("owner_account_id").notNull(),
  intentId: uuid("intent_id")
    .notNull()
    .references(() => intents.id),
  status: approvalStatus("status").notNull().default("pending"),
  note: text("note"),
  /** Smallest acceptable output of the swap, in the token's smallest unit, fixed when the ask was made. */
  minAmountOut: text("min_amount_out").notNull().default("1"),
  txId: text("tx_id"),
  txStatus: text("tx_status"),
  /** Set once the owner's answer has been written to `decisions`. */
  loggedAt: timestamp("logged_at", { withTimezone: true }),
  /** A pending ask past this time reads as expired and cannot be approved. Set to the ask's time + 30 minutes. */
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '30 minutes'`),
  createdAt: createdAt(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/** Short price history read from the Uniswap V2 pool, one row per worker tick and token. */
export const pricePoints = pgTable(
  "price_points",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tokenId: text("token_id").notNull(),
    /** ETH per one whole token, from the pool's reserves. */
    price: doublePrecision("price").notNull(),
    /** WETH reserve in wei. */
    reserveEth: text("reserve_eth").notNull(),
    reserveToken: text("reserve_token").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_points_token_at").on(t.tokenId, t.at)],
);

/** The worker's last heartbeat and what it saw, for the dashboard. One row, id = 1. */
export const workerStatus = pgTable("worker_status", {
  id: integer("id").primaryKey(),
  lastTickAt: timestamp("last_tick_at", { withTimezone: true }).notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
});

/** One row per worker tick, also when it failed; the worker prunes rows older than 7 days. */
export const workerTicks = pgTable(
  "worker_ticks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    vaultsRead: integer("vaults_read").notNull(),
    decisions: integer("decisions").notNull(),
    error: text("error"),
  },
  (t) => [index("worker_ticks_at").on(t.at)],
);

/** Every step of every worker tick, for the operations console. Owner null = a global step with no owner's data. Pruned after 3 days. */
export const agentEvents = pgTable(
  "agent_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    tickId: uuid("tick_id").notNull(),
    ownerAccountId: text("owner_account_id"),
    vault: text("vault"),
    cardId: uuid("card_id"),
    kind: text("kind").$type<AgentEventKind>().notNull(),
    status: text("status").$type<AgentEventStatus>().notNull(),
    ms: integer("ms"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("agent_events_owner_at").on(t.ownerAccountId, t.at.desc()), index("agent_events_at").on(t.at.desc())],
);

/** No longer written or read (the feedback feature was cut). Kept so existing rows are not dropped. */
export const proposals = pgTable("proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  cardId: uuid("card_id")
    .notNull()
    .references(() => cards.id),
  change: jsonb("change").$type<{ field: string; from: number; to: number }>().notNull(),
  reason: text("reason").notNull(),
  status: proposalStatus("status").notNull().default("pending"),
  /** Set once the worker has recorded an accepted change. */
  loggedAt: timestamp("logged_at", { withTimezone: true }),
  createdAt: createdAt(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/** Request counts per rate-limit key and window, shared by every api replica. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

/**
 * One row per vault deploy the api started, so the daily budget counts money spent, not vaults saved.
 * "pending" while the deploy runs; "saved" once the vault row exists; "deployed" when the chain has the
 * contract (address set) but the vault row could not be saved yet; "failed" when nothing was deployed.
 */
export const deployAttempts = pgTable(
  "deploy_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status", { enum: ["pending", "saved", "deployed", "failed"] }).notNull().default("pending"),
    contractId: text("contract_id"),
    address: text("address"),
  },
  (t) => [index("deploy_attempts_started_at").on(t.startedAt), index("deploy_attempts_account").on(t.accountId, t.startedAt)],
);

/**
 * Rules Alter found on its own in a token's prices (packages/core/src/suggest.ts), waiting for the owner.
 * "pending": shown; "accepted": the owner armed it as `card_id`; "dismissed": not offered again for a while;
 * "expired": it no longer qualifies, or its time ran out. Nothing here ever trades: only an accepted card does.
 */
export const suggestionStatus = pgEnum("suggestion_status", ["pending", "accepted", "dismissed", "expired"]);

export const suggestions = pgTable(
  "suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerAccountId: text("owner_account_id").notNull(),
    tokenId: text("token_id").notNull(),
    side: text("side", { enum: ["buy", "sell"] }).notNull(),
    conditions: jsonb("conditions").$type<CardConditions>().notNull(),
    action: jsonb("action").$type<CardAction>().notNull(),
    evidence: jsonb("evidence").$type<SuggestionEvidence>().notNull(),
    /** Token, side and every number (ruleKeyOf): the same rule found again updates this row. */
    ruleKey: text("rule_key").notNull(),
    status: suggestionStatus("status").notNull().default("pending"),
    cardId: uuid("card_id").references(() => cards.id),
    createdAt: createdAt(),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("suggestions_owner_status").on(t.ownerAccountId, t.status),
    // One pending row per rule per owner.
    uniqueIndex("suggestions_owner_rule_pending").on(t.ownerAccountId, t.ruleKey).where(sql`${t.status} = 'pending'`),
  ],
);

/** "open": shown to the owner. "dismissed": hidden until a newer refusal for the same key. "applied": the owner took the fix. */
export const coachStatus = pgEnum("coach_status", ["open", "dismissed", "applied"]);

/**
 * What the coach found the owner doing wrong (docs/coach/contract.md): one row per owner per finding key
 * (`<cardId>:<check>` or `owner:<check>`). The worker writes it from diagnose(); the api lists, applies, dismisses.
 */
export const coachFindings = pgTable(
  "coach_findings",
  {
    ownerAccountId: text("owner_account_id").notNull(),
    key: text("key").notNull(),
    finding: jsonb("finding").$type<CoachFinding>().notNull(),
    status: coachStatus("status").notNull().default("open"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ownerAccountId, t.key] })],
);

/** When the worker last looked for suggestions for an owner, and what it found. One row per owner. */
export const suggestionRuns = pgTable("suggestion_runs", {
  ownerAccountId: text("owner_account_id").primaryKey(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull(),
  detail: jsonb("detail").$type<{ tokens: number; found: number; failed: string[] }>().notNull(),
});

/**
 * A trade the owner asked for in the chat and confirmed with one tap, for the agent to send from their vault
 * with its own key (no wallet signature). The api writes the row; the worker, the only process with the
 * agent key, sends it on its next tick. The vault's own limits still bind it on chain.
 * "pending": waiting for the worker. "sending": the worker is sending it (a crash here is settled from the
 * chain by the order's memo or the vault's events). "done" / "failed": final. "unknown": sent, receipt not read yet.
 */
export const chatOrderStatus = pgEnum("chat_order_status", ["pending", "sending", "done", "failed", "unknown"]);

export const chatOrders = pgTable(
  "chat_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerAccountId: text("owner_account_id").notNull(),
    side: text("side", { enum: ["buy", "sell"] }).notNull(),
    tokenId: text("token_id").notNull(),
    tokenSymbol: text("token_symbol").notNull(),
    /** ETH to spend (buy) or tokens to sell (sell): the decimal string the owner confirmed, never rounded. */
    amount: text("amount").notNull(),
    status: chatOrderStatus("status").notNull().default("pending"),
    txId: text("tx_id"),
    txStatus: text("tx_status"),
    /** Why it did not trade, in words for the owner. */
    error: text("error"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    index("chat_orders_owner_created").on(t.ownerAccountId, t.createdAt),
    // One open order per owner: a second tap or a second tab cannot queue the same trade twice.
    uniqueIndex("chat_orders_owner_open").on(t.ownerAccountId).where(sql`${t.status} in ('pending', 'sending', 'unknown')`),
  ],
);
