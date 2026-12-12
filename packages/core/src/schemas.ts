import { z } from "zod";

// This package is pure: no network, no database, no Node-only imports.
//
// Units: every amount is in the base token the wallet holds (ETH), as a
// decimal number of whole ETH (on chain it is wei, 1e18). There is no USD oracle anywhere in Alter.
// Identity: accounts, vaults and tokens are lowercase EVM addresses ("0x" + 40 hex). Field names that
// still say accountId / tokenId / contractId hold such an address.

export const BASE_TOKEN = "ETH";

/** A token address: lowercase EVM address ("0x" + 40 hex). The token ID of a Trade, Card, Charter and so on. */
export const TokenIdSchema = z.string().regex(/^0x[0-9a-f]{40}$/, "expected a lowercase stock address like 0x4200000000000000000000000000000000000006");

/** An address in any case becomes lowercase; anything that is not an address comes back unchanged (so "ETH" stays). Compare stored IDs through this. */
export function normalizeTokenId(id: string): string {
  const t = id.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(t) ? t.toLowerCase() : id;
}

/** Same as normalizeTokenId; the name apps already use. */
export const canonicalTokenId = normalizeTokenId;

/** Whether two token IDs name the same token, however each is written. */
export const sameTokenId = (a: string, b: string) => normalizeTokenId(a) === normalizeTokenId(b);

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
/** Least ETH a card may spend per trade. */
export const CARD_MIN_SIZE_ETH = 0.00005;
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
    .max(CARD_MAX_EXPOSURE_PCT, `A card must stop buying by the time the stock is ${CARD_MAX_EXPOSURE_PCT}% of the wallet.`),
});
export type CardConditions = z.infer<typeof CardConditionsSchema>;

export const TradeSideSchema = z.enum(["buy", "sell"]);
export type TradeSide = z.infer<typeof TradeSideSchema>;

/**
 * Buy: spend ETH on the token. `side` is left out on buy cards (every card saved before selling existed
 * is a buy), so their stored JSON, and every hash over it, is unchanged.
 */
export const BuyActionSchema = z
  .object({
    side: z.literal("buy").optional(),
    /** The token the card trades. */
    tokenOut: TokenIdSchema,
    /** ETH to spend each time the card fires. */
    sizeAmount: AmountSchema.min(CARD_MIN_SIZE_ETH, `A card must spend at least ${CARD_MIN_SIZE_ETH} ETH each time it buys.`),
  })
  .strict();
/** Sell: sell a share of the vault's holding of the token for ETH. Needs a vault that can sell (version 2). */
export const SellActionSchema = z
  .object({
    side: z.literal("sell"),
    /** The token the card trades (here: sells for ETH). */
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
  /** Always the base token: the leg the Charter's ETH limits are measured in. */
  tokenIn: z.literal(BASE_TOKEN),
  /** The token traded: bought with ETH, or sold for ETH. */
  tokenOut: TokenIdSchema,
  /** Display name for tokenOut, used only in explanations. */
  tokenOutSymbol: z.string().optional(),
  /** ETH value of the trade: spent on a buy; expected to arrive on a sell (from a live quote). */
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
  /** Hash of the ownerSwap / ownerSell transaction the owner wallet already sent, for approvals. */
  txId: z.string().min(1).max(100).optional(),
  note: z.string().max(500).optional(),
});
export type ApprovalInput = z.infer<typeof ApprovalInputSchema>;

// ---------- State ----------

/** What `evaluate` needs to know at decision time. */
export const AgentStateSchema = z.object({
  /** The wallet's pause switch. */
  paused: z.boolean(),
  /** ETH the agent has already spent on its own in the current UTC day. */
  spentTodayAmount: z.number().min(0),
});
export type AgentState = z.infer<typeof AgentStateSchema>;

export const PricePointSchema = z.object({
  at: IsoDateTimeSchema,
  /** ETH per one whole token. */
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

// ---------- History, habits, replay ----------

/**
 * One swap of an account, normalised. Amounts are decimal numbers of whole
 * units. ETH is written "ETH"; every other token is a token address.
 */
export const TradeSchema = z.object({
  /** Block time of the swap. */
  ts: IsoDateTimeSchema,
  tokenIn: z.union([z.literal(BASE_TOKEN), TokenIdSchema]),
  tokenOut: z.union([z.literal(BASE_TOKEN), TokenIdSchema]),
  amountIn: AmountSchema,
  amountOut: AmountSchema,
  /** Transaction hash. */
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
    /** Median ETH per supporting trade: spent on a buy, received for a sell. */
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
