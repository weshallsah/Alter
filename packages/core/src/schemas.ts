import { z } from "zod";

// This package is pure: no network, no database, no Node-only imports.

/** A token identifier. Hedera token ID ("0.0.x") or the literal "HBAR". Format is not enforced yet. */
export const TokenIdSchema = z.string().min(1);

const UsdSchema = z.number().positive();
const BpsSchema = z.number().int().min(0).max(10_000);
const IsoDateTimeSchema = z.iso.datetime();

// ---------- Charter ----------

export const CharterSchema = z.object({
  allowedTokens: z.array(TokenIdSchema),
  bannedTokens: z.array(TokenIdSchema),
  maxTradeUsd: UsdSchema,
  dailyCapUsd: UsdSchema,
  maxSlippageBps: BpsSchema,
  /** The owner's own words describing what the agent may do. */
  statement: z.string().min(1),
  /** Hash of the charter contents. The hashing scheme is decided with the smart wallet contract. */
  hash: z.string().min(1),
  version: z.number().int().positive(),
});
export type Charter = z.infer<typeof CharterSchema>;

/** What the owner submits. `hash` and `version` are assigned by the server. */
export const CharterInputSchema = CharterSchema.omit({ hash: true, version: true });
export type CharterInput = z.infer<typeof CharterInputSchema>;

// ---------- Card ----------

export const CardStatusSchema = z.enum(["draft", "armed", "paused"]);
export type CardStatus = z.infer<typeof CardStatusSchema>;

export const CardConditionsSchema = z.object({
  /** Signed percent move that triggers the card. Negative means a drop. */
  priceChangePct: z.number(),
  windowMin: z.number().int().positive(),
  minMinutesSinceLastTrade: z.number().int().min(0),
  maxExposurePct: z.number().min(0).max(100),
});
export type CardConditions = z.infer<typeof CardConditionsSchema>;

export const TradeSideSchema = z.enum(["buy", "sell"]);
export type TradeSide = z.infer<typeof TradeSideSchema>;

export const CardActionSchema = z.object({
  side: TradeSideSchema,
  tokenIn: TokenIdSchema,
  tokenOut: TokenIdSchema,
  sizeUsd: UsdSchema,
});
export type CardAction = z.infer<typeof CardActionSchema>;

export const CardSchema = z.object({
  id: z.uuid(),
  /** The owner's plain-language description the card was built from. */
  sourceText: z.string().min(1),
  conditions: CardConditionsSchema,
  action: CardActionSchema,
  status: CardStatusSchema,
});
export type Card = z.infer<typeof CardSchema>;

/** What the owner submits. `id` is assigned by the server; new cards start as drafts. */
export const CardInputSchema = CardSchema.omit({ id: true, status: true });
export type CardInput = z.infer<typeof CardInputSchema>;

export const CardStatusUpdateSchema = z.object({ status: CardStatusSchema });
export type CardStatusUpdate = z.infer<typeof CardStatusUpdateSchema>;

// ---------- Intent ----------

export const IntentSchema = z.object({
  id: z.uuid(),
  cardId: z.uuid(),
  tokenIn: TokenIdSchema,
  tokenOut: TokenIdSchema,
  amountInUsd: UsdSchema,
  maxSlippageBps: BpsSchema,
  reason: z.string().min(1),
  createdAt: IsoDateTimeSchema,
});
export type Intent = z.infer<typeof IntentSchema>;

// ---------- Decision ----------

export const VerdictSchema = z.enum(["allow", "ask", "refuse"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const CheckSchema = z.object({
  name: z.string().min(1),
  pass: z.boolean(),
  detail: z.string(),
});
export type Check = z.infer<typeof CheckSchema>;

export const DecisionSchema = z.object({
  intentId: z.uuid(),
  verdict: VerdictSchema,
  checks: z.array(CheckSchema),
  /** Name of the first check that failed, if any. */
  failedCheck: z.string().optional(),
  charterHash: z.string().min(1),
  explanation: z.string(),
  /** Hedera transaction ID of the trade, if one was sent. */
  txId: z.string().optional(),
  /** Sequence number of the HCS message that logged this decision. */
  hcsSequence: z.number().int().nonnegative().optional(),
});
export type Decision = z.infer<typeof DecisionSchema>;

// ---------- Approval ----------

/** The owner's answer to a decision whose verdict was "ask". */
export const ApprovalInputSchema = z.object({
  approved: z.boolean(),
  note: z.string().optional(),
});
export type ApprovalInput = z.infer<typeof ApprovalInputSchema>;

// ---------- Agent state ----------

/**
 * What `evaluate` needs to know about the agent at decision time.
 * Provisional: the fields will be settled when `evaluate` is implemented.
 */
export const AgentStateSchema = z.object({
  now: IsoDateTimeSchema,
  spentTodayUsd: z.number().min(0),
  lastTradeAt: IsoDateTimeSchema.nullable(),
  /** Share of the portfolio currently held in the token being bought, in percent. */
  exposurePct: z.number().min(0).max(100),
});
export type AgentState = z.infer<typeof AgentStateSchema>;
