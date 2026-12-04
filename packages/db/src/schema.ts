import type { CardAction, CardConditions, Check } from "@alter/core";
import {
  bigint,
  bigserial,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const usd = (name: string) => numeric(name, { precision: 18, scale: 6, mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const cardStatus = pgEnum("card_status", ["draft", "armed", "paused"]);
export const verdict = pgEnum("verdict", ["allow", "ask", "refuse"]);
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected"]);

/** One row per charter version. A new version is a new row; old rows are kept. */
export const charters = pgTable("charters", {
  id: uuid("id").primaryKey().defaultRandom(),
  version: integer("version").notNull().unique(),
  hash: text("hash").notNull().unique(),
  statement: text("statement").notNull(),
  allowedTokens: text("allowed_tokens").array().notNull(),
  bannedTokens: text("banned_tokens").array().notNull(),
  maxTradeUsd: usd("max_trade_usd").notNull(),
  dailyCapUsd: usd("daily_cap_usd").notNull(),
  maxSlippageBps: integer("max_slippage_bps").notNull(),
  createdAt: createdAt(),
});

export const cards = pgTable("cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceText: text("source_text").notNull(),
  conditions: jsonb("conditions").$type<CardConditions>().notNull(),
  action: jsonb("action").$type<CardAction>().notNull(),
  status: cardStatus("status").notNull().default("draft"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const intents = pgTable("intents", {
  id: uuid("id").primaryKey().defaultRandom(),
  cardId: uuid("card_id")
    .notNull()
    .references(() => cards.id),
  tokenIn: text("token_in").notNull(),
  tokenOut: text("token_out").notNull(),
  amountInUsd: usd("amount_in_usd").notNull(),
  maxSlippageBps: integer("max_slippage_bps").notNull(),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

/**
 * Append-only. The first migration installs triggers that reject UPDATE, DELETE
 * and TRUNCATE on this table. A later event for the same intent is a new row.
 */
export const decisions = pgTable("decisions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  intentId: uuid("intent_id")
    .notNull()
    .references(() => intents.id),
  verdict: verdict("verdict").notNull(),
  checks: jsonb("checks").$type<Check[]>().notNull(),
  failedCheck: text("failed_check"),
  charterHash: text("charter_hash").notNull(),
  explanation: text("explanation").notNull(),
  txId: text("tx_id"),
  hcsSequence: bigint("hcs_sequence", { mode: "number" }),
  createdAt: createdAt(),
});

/** The owner's answer to a decision whose verdict was "ask". */
export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  intentId: uuid("intent_id")
    .notNull()
    .references(() => intents.id),
  status: approvalStatus("status").notNull().default("pending"),
  note: text("note"),
  createdAt: createdAt(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});
