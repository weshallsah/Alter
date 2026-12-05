import { z } from "zod";

// This package is pure: no network, no database, no Node-only imports.
//
// Units: every amount is in the base token the wallet holds (HBAR), as a
// decimal number of whole HBAR. There is no USD oracle anywhere in Alter.

export const BASE_TOKEN = "HBAR";

/** A Hedera token ID ("0.0.x"), written the one canonical way: no leading zeros. */
export const TokenIdSchema = z.string().regex(/^0\.0\.(0|[1-9]\d*)$/, "expected a Hedera token ID like 0.0.1183558, without leading zeros");

/** "0.0.01183558" -> "0.0.1183558"; anything that is not a 0.0.x ID comes back unchanged. Compare stored IDs through this. */
export function canonicalTokenId(id: string): string {
  const m = /^0\.0\.(\d+)$/.exec(id.trim());
  return m ? `0.0.${m[1]!.replace(/^0+(?=\d)/, "")}` : id;
}

/** Whether two token IDs name the same token, however each is written. */
export const sameTokenId = (a: string, b: string) => canonicalTokenId(a) === canonicalTokenId(b);

const AmountSchema = z.number().positive().finite();
const BpsSchema = z.number().int().min(0).max(10_000);
const IsoDateTimeSchema = z.iso.datetime();

// ---------- Charter ----------

export const CharterSchema = z.object({
  allowedTokens: z.array(TokenIdSchema),
  bannedTokens: z.array(TokenIdSchema),
  /** Per-trade limit. Above it the agent must ask the owner. */
  maxTradeAmount: AmountSchema,
  /** Most the agent may spend on its own in one UTC day. */
  dailyCapAmount: AmountSchema,
  maxSlippageBps: BpsSchema,
  /** The owner's own words describing what the agent may do. Never interpreted by code. */
  statement: z.string().min(1).max(2000),
  /** sha256 of the canonical JSON of the fields above. */
  hash: z.string().min(1),
  version: z.number().int().positive(),
});
export type Charter = z.infer<typeof CharterSchema>;

/** What the owner submits. `hash` and `version` are assigned by the server. */
export const CharterInputSchema = CharterSchema.omit({ hash: true, version: true });
export type CharterInput = z.infer<typeof CharterInputSchema>;

// ---------- Card ----------

/** "rejected": the owner turned the habit down; it is kept so it is not offered again. */
export const CardStatusSchema = z.enum(["draft", "armed", "paused", "rejected", "pending_allow"]);
export type CardStatus = z.infer<typeof CardStatusSchema>;

// Every fire costs the shared agent gas, so a card cannot fire tiny trades back to back.
/** Least wait between a card's trades, in minutes. */
export const CARD_MIN_WAIT_MIN = 5;
/** Least HBAR a card may spend per trade. */
export const CARD_MIN_SIZE_HBAR = 0.5;
/** Highest share of the wallet a card may buy its token up to, in percent. */
export const CARD_MAX_EXPOSURE_PCT = 50;
/** Least share of the holding a sell card may sell per trade, in percent. */
export const CARD_MIN_SELL_PCT = 1;

export const CardConditionsSchema = z.object({
  /** Signed percent move that triggers the card. Negative means a drop. */
  priceChangePct: z.number().finite().refine((n) => n !== 0, "must not be 0"),
  /** The move is measured over this many minutes. */
  windowMin: z.number().int().positive().max(1440),
  /** The card stays quiet for this long after it last fired. */
  minMinutesSinceLastTrade: z
    .number()
    .int()
    .min(CARD_MIN_WAIT_MIN, `A card must wait at least ${CARD_MIN_WAIT_MIN} minutes between trades.`),
  /**
   * Share of the wallet's value, in percent, the token is held to. A buy card only fires while the token
   * is below it (a ceiling); a sell card only fires while the token is above it (a floor; 0 sells down to nothing).
   */
  maxExposurePct: z
    .number()
    .min(0)
    .max(CARD_MAX_EXPOSURE_PCT, `A card must stop buying by the time the token is ${CARD_MAX_EXPOSURE_PCT}% of the wallet.`),
});
export type CardConditions = z.infer<typeof CardConditionsSchema>;

export const TradeSideSchema = z.enum(["buy", "sell"]);
export type TradeSide = z.infer<typeof TradeSideSchema>;

/**
 * Buy: spend HBAR on the token. `side` is left out on buy cards (every card saved before selling existed
 * is a buy), so their stored JSON, and every hash over it, is unchanged.
 */
export const BuyActionSchema = z
  .object({
    side: z.literal("buy").optional(),
    /** The token the card trades. */
    tokenOut: TokenIdSchema,
    /** HBAR to spend each time the card fires. */
    sizeAmount: AmountSchema.min(CARD_MIN_SIZE_HBAR, `A card must spend at least ${CARD_MIN_SIZE_HBAR} HBAR each time it buys.`),
  })
  .strict();
/** Sell: sell a share of the vault's holding of the token for HBAR. Needs a vault that can sell (version 2). */
export const SellActionSchema = z
  .object({
    side: z.literal("sell"),
    /** The token the card trades (here: sells for HBAR). */
    tokenOut: TokenIdSchema,
    /** Percent of the vault's holding of the token to sell each time the card fires. */
    sellPct: z
      .number()
      .finite()
      .min(CARD_MIN_SELL_PCT, `A sell card must sell at least ${CARD_MIN_SELL_PCT}% of the holding each time.`)
      .max(100, "A sell card cannot sell more than 100% of the holding."),
  })
  .strict();
export const CardActionSchema = z.union([BuyActionSchema, SellActionSchema]);
export type BuyAction = z.infer<typeof BuyActionSchema>;
export type SellAction = z.infer<typeof SellActionSchema>;
export type CardAction = z.infer<typeof CardActionSchema>;

/** "buy" or "sell"; an action without `side` is a buy. */
export const sideOf = (action: { side?: TradeSide }): TradeSide => action.side ?? "buy";
export const isSellAction = (action: CardAction): action is SellAction => action.side === "sell";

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
  /** Left out for a buy, like the card's own action. */
  side: z.literal("sell").optional(),
  /** Always the base token: the leg the Charter's HBAR limits are measured in. */
  tokenIn: z.literal(BASE_TOKEN),
  /** The token traded: bought with HBAR, or sold for HBAR. */
  tokenOut: TokenIdSchema,
  /** Display name for tokenOut, used only in explanations. */
  tokenOutSymbol: z.string().optional(),
  /** HBAR value of the trade: spent on a buy; expected to arrive on a sell (from a live quote). */
  amountIn: AmountSchema,
  /** A sell's size in whole tokens. */
  tokenAmount: AmountSchema.optional(),
  /** Slippage the trade is expected to suffer at this size (pool fee plus price impact), from a live quote. */
  expectedSlippageBps: BpsSchema,
  reason: z.string().min(1),
  createdAt: IsoDateTimeSchema,
});
export type Intent = z.infer<typeof IntentSchema>;

// ---------- Decision ----------

export const VerdictSchema = z.enum(["allow", "ask", "refuse"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const CHECK_NAMES = [
  "paused",
  "token_banned",
  "token_allowlisted",
  "slippage",
  "daily_cap",
  "per_trade_limit",
] as const;
export const CheckNameSchema = z.enum(CHECK_NAMES);
export type CheckName = z.infer<typeof CheckNameSchema>;

export const CheckSchema = z.object({
  name: CheckNameSchema,
  pass: z.boolean(),
  detail: z.string(),
});
export type Check = z.infer<typeof CheckSchema>;

export const DecisionSchema = z.object({
  intentId: z.uuid(),
  verdict: VerdictSchema,
  /** The checks that ran, in order. Evaluation stops at the first failure. */
  checks: z.array(CheckSchema),
  /** Name of the check that failed, if any. */
  failedCheck: CheckNameSchema.optional(),
  charterHash: z.string().min(1),
  /** Plain-language reason that names the Charter rule. */
  explanation: z.string(),
});
export type Decision = z.infer<typeof DecisionSchema>;

// ---------- Approval ----------

/** The owner's answer to a decision whose verdict was "ask". */
export const ApprovalInputSchema = z.object({
  approved: z.boolean(),
  /** ScheduleSign transaction the browser already executed, for approvals. */
  txId: z.string().min(1).max(100).optional(),
  note: z.string().max(500).optional(),
});
export type ApprovalInput = z.infer<typeof ApprovalInputSchema>;

// ---------- State ----------

/** What `evaluate` needs to know at decision time. */
export const AgentStateSchema = z.object({
  /** The wallet's pause switch. */
  paused: z.boolean(),
  /** HBAR the agent has already spent on its own in the current UTC day. */
  spentTodayAmount: z.number().min(0),
});
export type AgentState = z.infer<typeof AgentStateSchema>;

export const PricePointSchema = z.object({
  at: IsoDateTimeSchema,
  /** HBAR per one whole token. */
  price: z.number().positive(),
});
export type PricePoint = z.infer<typeof PricePointSchema>;

/** What `matchCard` needs to know about the market for the card's token. */
export const MarketStateSchema = z.object({
  now: IsoDateTimeSchema,
  /** Recent prices of the card's token, in any order. The newest point is the current price. */
  prices: z.array(PricePointSchema),
});
export type MarketState = z.infer<typeof MarketStateSchema>;

/** What `matchCard` needs to know about the agent for one card. */
export const CardAgentStateSchema = z.object({
  /** When this card last fired (any verdict), or null if it never has. */
  lastTradeAt: IsoDateTimeSchema.nullable(),
  /** Share of the wallet's value currently held in the card's token, in percent. */
  exposurePct: z.number().min(0).max(100),
});
export type CardAgentState = z.infer<typeof CardAgentStateSchema>;

// ---------- HCS log entries ----------

/** One decision as written to the HCS topic. Kept well under 1 KB. */
export const HcsDecisionMessageSchema = z.object({
  v: z.literal(1),
  type: z.literal("decision"),
  /** The agent's Hedera account ID. */
  agent: z.string(),
  /** The vault owner's account ID and the vault's EVM address. Absent on entries from before per-user vaults. */
  owner: z.string().optional(),
  vault: z.string().optional(),
  intentHash: z.string(),
  cardId: z.string(),
  verdict: VerdictSchema,
  failedCheck: CheckNameSchema.nullable(),
  charterHash: z.string(),
  txId: z.string().nullable(),
  /** sha256 of the evidence (the habit and its trades) the card was built from. Absent on cards without a habit. */
  evidenceHash: z.string().optional(),
  /** Set on follow-up entries: the owner's answer to an "ask", or "settled" for the late result of a trade whose receipt was lost. */
  event: z.enum(["approved", "rejected", "settled"]).optional(),
  ts: IsoDateTimeSchema,
});
export type HcsDecisionMessage = z.infer<typeof HcsDecisionMessageSchema>;

/** Written once when a Charter version is saved, before any decision made under it. */
export const HcsCharterMessageSchema = z.object({
  v: z.literal(1),
  type: z.literal("charter"),
  agent: z.string(),
  owner: z.string().optional(),
  vault: z.string().optional(),
  charterHash: z.string(),
  version: z.number().int(),
  ts: IsoDateTimeSchema,
});
export type HcsCharterMessage = z.infer<typeof HcsCharterMessageSchema>;

/** Written when the owner confirmed a suggested change to a card. Nothing writes this any more; old entries stay readable. */
export const HcsCardUpdateMessageSchema = z.object({
  v: z.literal(1),
  type: z.literal("card_update"),
  agent: z.string(),
  cardId: z.string(),
  /** Changed fields: [before, after]. */
  diff: z.record(z.string(), z.tuple([z.unknown(), z.unknown()])),
  ts: IsoDateTimeSchema,
});
export type HcsCardUpdateMessage = z.infer<typeof HcsCardUpdateMessageSchema>;

export const HcsMessageSchema = z.discriminatedUnion("type", [
  HcsDecisionMessageSchema,
  HcsCharterMessageSchema,
  HcsCardUpdateMessageSchema,
]);
export type HcsMessage = z.infer<typeof HcsMessageSchema>;

// ---------- History, habits, replay ----------

export const NetworkSchema = z.enum(["testnet", "mainnet"]);
export type Network = z.infer<typeof NetworkSchema>;

/**
 * One swap of an account, normalised. Amounts are decimal numbers of whole
 * units. HBAR is written "HBAR"; every other token is a Hedera token ID.
 */
export const TradeSchema = z.object({
  /** Consensus time of the swap. */
  ts: IsoDateTimeSchema,
  tokenIn: z.union([z.literal(BASE_TOKEN), TokenIdSchema]),
  tokenOut: z.union([z.literal(BASE_TOKEN), TokenIdSchema]),
  amountIn: AmountSchema,
  amountOut: AmountSchema,
  /** Hedera transaction ID, "0.0.x@seconds.nanos". */
  txId: z.string().min(1),
});
export type Trade = z.infer<typeof TradeSchema>;

/** A repeated way of buying one token, found in an account's history by code (no LLM). */
export const HabitSchema = z
  .object({
    /** Left out for a buy habit (every habit found before sell habits existed), so its evidence hash is unchanged. */
    side: z.literal("sell").optional(),
    token: TokenIdSchema,
    /** Median price change before the supporting trades, in percent: negative (a drop) for buys, positive (a rise) for sells. */
    medianDipPct: z.number().finite().refine((n) => n !== 0, "must not be 0"),
    /** Median HBAR per supporting trade: spent on a buy, received for a sell. */
    medianSize: AmountSchema,
    /** Sell habits: median share of the then holding sold, in percent, where the history shows the holding. */
    medianSellPct: z.number().positive().max(100).optional(),
    /** Median minutes between consecutive supporting trades. */
    medianGapMin: z.number().min(0).finite(),
    /** Buy habits: median gain of sells over their matching buys, in percent. Shown only. */
    takeProfitPct: z.number().finite().optional(),
    /** Number of supporting trades. */
    count: z.number().int().min(1),
    /** Days from the first to the last supporting trade. */
    periodDays: z.number().min(0).finite(),
    /** Transaction IDs of the supporting trades, oldest first. */
    evidenceTxIds: z.array(z.string().min(1)).min(1),
    /** The window, in minutes, the move was measured over. */
    windowMin: z.number().int().positive().max(1440),
  })
  .refine((h) => (h.side === "sell" ? h.medianDipPct > 0 : h.medianDipPct < 0), {
    message: "a buy habit follows a drop, a sell habit a rise",
    path: ["medianDipPct"],
  });
export type Habit = z.infer<typeof HabitSchema>;

/** What replaying a card over past prices found. Counts only: no profit or loss. */
export const ReplayReportSchema = z.object({
  /** Times the card would have fired. */
  fired: z.number().int().min(0),
  /** Fires within the tolerance of one of the owner's real buys. */
  coincided: z.number().int().min(0),
  /** Fires with no real buy nearby. */
  extra: z.number().int().min(0),
  /** Real buys with no fire nearby. */
  missed: z.number().int().min(0),
  /** Real buys of the card's token in the period. */
  realTrades: z.number().int().min(0),
  toleranceMin: z.number().positive(),
  fires: z.array(z.object({ at: IsoDateTimeSchema, matchedTxId: z.string().optional() })),
});
export type ReplayReport = z.infer<typeof ReplayReportSchema>;

/**
 * The evidence a history-learned card rests on, fixed when the owner armed it.
 * Counts only: no price, profit or loss.
 */
export const CardEvidenceSchema = z.object({
  /** The owner's own trades the habit was found in. */
  supportingTrades: z.number().int().min(0),
  /** First and last supporting trade. */
  from: IsoDateTimeSchema,
  to: IsoDateTimeSchema,
  /** The most recent supporting trade. */
  lastObserved: IsoDateTimeSchema,
  /** The armed card (with any numbers the owner edited) replayed over the same history. Null when there were too few prices. */
  backtest: z
    .object({
      fired: z.number().int().min(0),
      matched: z.number().int().min(0),
      extra: z.number().int().min(0),
      missed: z.number().int().min(0),
      realTrades: z.number().int().min(0),
    })
    .nullable(),
});
export type CardEvidence = z.infer<typeof CardEvidenceSchema>;
