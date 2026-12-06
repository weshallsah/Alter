// Shapes of the API responses the dashboard reads. Kept in step with apps/api by hand.

export interface WalletToken {
  tokenId: string;
  symbol: string;
  amount: number;
  priceHbar: number | null;
  valueHbar: number | null;
}

export interface Account {
  accountId: string;
  url: string;
  balanceHbar: number;
}

export interface Charter {
  version: number;
  hash: string;
  statement: string;
  allowedTokens: string[];
  bannedTokens: string[];
  maxTradeAmount: number;
  dailyCapAmount: number;
  maxSlippageBps: number;
  hcsSequence: number | null;
}

/** GET /wallet: the signed-in user's vault (AlterVault), read from the contract and the mirror node. */
export interface Party {
  address: string;
  accountId: string | null;
  url: string | null;
}

export interface VaultView {
  vaultId: string;
  address: string;
  url: string;
  owner: Party;
  /** Null when the owner has revoked the agent. */
  agent: (Party & { isWorkerAgent: boolean }) | null;
  balanceHbar: number;
  tokens: { tokenId: string; symbol: string; amount: number }[];
  perTradeLimit: number;
  dailyCap: number;
  spentToday: number;
  remainingToday: number;
  allowlist: { tokenId: string; symbol: string }[];
  paused: boolean;
}

/** GET /status (apps/api/src/routes/status.ts). */
export interface Status {
  network: string;
  enforcement: string;
  approvalPath: string;
  llmConfigured: boolean;
  chainError: string | null;
  wallet: {
    address: string;
    contractId: string;
    url: string;
    balanceHbar: number;
    paused: boolean;
    perTradeLimit: number;
    dailyCap: number;
    spentToday: number;
    /** False after the owner revokes Alter's agent. */
    agentActive: boolean;
    tokens: WalletToken[];
  } | null;
  agent: Account | null;
  topic: { topicId: string; url: string } | null;
  worker: { lastTickAt: string; secondsAgo: number; configured?: boolean } | null;
  charter: Charter | null;
}

export interface CardConditions {
  priceChangePct: number;
  windowMin: number;
  minMinutesSinceLastTrade: number;
  maxExposurePct: number;
}

export type TradeSide = "buy" | "sell";

/** Buy: spend `sizeAmount` HBAR on the token. `side` is left out on buy cards. */
export interface BuyAction {
  side?: "buy";
  tokenOut: string;
  sizeAmount: number;
}
/** Sell: sell `sellPct` percent of the vault's holding of the token for HBAR. */
export interface SellAction {
  side: "sell";
  tokenOut: string;
  sellPct: number;
}
export type CardAction = BuyAction | SellAction;

export const sideOf = (action: { side?: TradeSide }): TradeSide => action.side ?? "buy";
export const isSell = (action: CardAction): action is SellAction => action.side === "sell";

export interface CardDraft {
  sourceText: string;
  /** For a sell card `maxExposurePct` is a floor: it sells only while the token is above it. */
  conditions: CardConditions;
  action: CardAction;
}

/** POST /cards/compile. `assumptions`: values code filled in that the owner did not write. */
export type CompileResult =
  | { status: "ok"; card: CardDraft; sentence: string; tokenSymbol: string; assumptions: string[] }
  | { status: "questions"; questions: string[] };

export type CardStatus = "draft" | "armed" | "paused" | "rejected" | "pending_allow";

export interface CardRow extends CardDraft {
  id: string;
  status: CardStatus;
  sentence: string;
  tokenSymbol: string;
  /** The habit the card was drafted from; null for chat-taught cards. */
  habit?: Habit | null;
  metrics: CardMetrics;
  /** For a history-learned card: the trades it rests on and its backtest. Null for chat-taught cards. */
  evidence: CardEvidence | null;
  /** "recorded": stored when the card was armed. "habit": rebuilt from the stored habit (no backtest). */
  evidenceSource: "recorded" | "habit" | null;
}

/** Operational counts from the decisions table. Never a price, profit or loss. */
export interface CardMetrics {
  fires: number;
  allowed: number;
  asked: number;
  approved: number;
  rejected: number;
  refused: number;
  lastFiredAt: string | null;
}

export interface CardEvidence {
  supportingTrades: number;
  from: string;
  to: string;
  lastObserved: string;
  backtest: { fired: number; matched: number; extra: number; missed: number; realTrades: number } | null;
}

export type Verdict = "allow" | "ask" | "refuse";

export interface DecisionRow {
  id: number;
  event: "evaluated" | "approved" | "rejected";
  verdict: Verdict;
  checks: { name: string; pass: boolean; detail: string }[];
  failedCheck: string | null;
  explanation: string;
  txId: string | null;
  txStatus: string | null;
  hcsSequence: number | null;
  createdAt: string;
  txUrl: string | null;
  hcsUrl: string | null;
  hcsMessageUrl: string | null;
  /** `amountIn`: HBAR spent (buy) or expected to arrive (sell); `tokenAmount`: a sale's size in whole tokens. */
  intent: { side?: TradeSide; amountIn: number; tokenAmount?: number | null; tokenOut: string; tokenOutSymbol: string | null; reason: string };
  card: { id: string; sentence: string };
}

export interface ApprovalRow {
  id: string;
  status: "pending" | "approved" | "rejected";
  scheduleId: string | null;
  scheduleUrl: string | null;
  /** The ownerSwap's minimum output in the token's smallest units, as the worker scheduled it. */
  minAmountOut?: string;
  /** The owner's ScheduleSign transaction, once signed. */
  txId?: string | null;
  txStatus?: string | null;
  /** Set once the worker has written the answer to HCS and to the decisions. */
  loggedAt?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  /** `amountIn`: HBAR spent (buy) or expected to arrive (sell); `tokenAmount`: a sale's size in whole tokens. */
  intent: { side?: TradeSide; amountIn: number; tokenAmount?: number | null; tokenOut: string; tokenOutSymbol: string | null; reason: string };
  card: { id: string; sentence: string };
}

// ---------- Habits (GET /habits, see apps/api/src/routes/habits.ts) ----------

export type Network = "testnet" | "mainnet";

/** One swap. HBAR is written "HBAR"; other tokens by Hedera ID. Amounts are whole units. */
export interface Trade {
  ts: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: number;
  amountOut: number;
  txId: string;
}

/** A trade a habit rests on, with its HashScan link. `seeded`: made by the seed-history script. */
export interface EvidenceTrade extends Trade {
  url: string;
  seeded: boolean;
}

export interface Habit {
  /** Left out for a buy habit. */
  side?: "sell";
  token: string;
  /** Negative (a drop) for a buy habit, positive (a rise) for a sell habit. */
  medianDipPct: number;
  /** HBAR per trade: spent on a buy, received for a sell. */
  medianSize: number;
  /** Sell habits: share of the holding sold, in percent, when the history shows it. */
  medianSellPct?: number;
  medianGapMin: number;
  /** Shown only; never automated. */
  takeProfitPct?: number;
  count: number;
  periodDays: number;
  evidenceTxIds: string[];
  windowMin: number;
}

/** Counts only: no profit or loss. */
export interface ReplayReport {
  fired: number;
  coincided: number;
  extra: number;
  missed: number;
  realTrades: number;
  toleranceMin: number;
  fires: { at: string; matchedTxId?: string }[];
}

/** What the owner already decided about a habit's token. */
export interface HabitCard {
  id: string;
  status: CardStatus;
  evidenceHash: string | null;
  sentence: string;
}

export interface FoundHabit {
  habit: Habit;
  /** What the owner did. */
  sentence: string;
  wordedBy: "code" | "llm";
  tokenSymbol: string;
  evidenceHash: string;
  /** True when every evidence trade is seeded demo data. */
  seeded: boolean;
  evidence: EvidenceTrade[];
  /** Every buy of the token in the period. `evidence`: it is one of the buys behind the habit. */
  buys: (EvidenceTrade & { evidence: boolean })[];
  draft: CardDraft;
  /** What the agent would do. */
  draftSentence: string;
  replay: ReplayReport | null;
  card: HabitCard | null;
}

export interface HabitsResponse {
  account: string;
  network: Network;
  /** Arming is offered only for the owner's own testnet account. */
  isOwner: boolean;
  source: "live" | "sample";
  label: string | null;
  note: string | null;
  period: { from: string; to: string };
  tradeCount: number;
  seededTradeCount: number;
  habits: FoundHabit[];
}

// ---------- Per-user vaults (mirrors packages/core/src/app.ts) ----------

export interface Vault {
  contractId: string;
  address: `0x${string}`;
  ownerAccountId: string;
  ownerEvm: `0x${string}`;
  deployTx: string;
  url: string;
  /** False for a vault made before selling existed; left out when unknown. */
  canSell?: boolean;
  /** The old vault, while the owner moves funds from it into this one. */
  movingFrom?: { contractId: string; address: `0x${string}` };
}

/** `depositToken` is a plain token transfer from your account into the vault `contractId` names, not a contract call. */
export type CallFn = "setLimits" | "setTokenAllowed" | "setPaused" | "deposit" | "withdraw" | "setAgent" | "withdrawToken" | "depositToken" | "ownerSwap" | "ownerSell";

/** One owner-signed contract call the api asks the browser wallet to sign. */
export interface Call {
  contractId: string;
  fn: CallFn;
  args: (string | boolean)[];
  gas: number;
  /** HBAR sent with a payable call, as a decimal string. */
  payableHbar?: string;
  /** Plain words shown in the review tray before signing. */
  label: string;
}

export interface Me {
  accountId: string;
  evmAddress: `0x${string}`;
  vault: Vault | null;
}

/** POST /wallet/agent and /wallet/agent/revoke: the setAgent call to sign, then POST /wallet/agent/confirm. */
export interface AgentPlan {
  calls: Call[];
  /** Absent for a revoke. */
  agent?: { address: string; accountId: string | null };
  warning?: string | null;
}

/** POST /cards (a confirmed chat-taught card): `calls` holds setTokenAllowed when the vault does not allow the token yet. */
export interface CreatedCard {
  card: Omit<CardRow, "metrics" | "evidence" | "evidenceSource">;
  calls: Call[];
}

/** What a suggestion rests on: how the rule did over past prices. Counts and price moves only. */
export interface SuggestionEvidence {
  fires: number;
  scored: number;
  wins: number;
  /** wins / scored, 0..1. */
  winRate: number;
  /** Median price move in the rule's favour after a fire, in percent. */
  medianMovePct: number;
  horizonMin: number;
  from: string;
  to: string;
  pricePoints: number;
  examples: { at: string; price: number; after: number }[];
}

/** A rule Alter found on its own in a token's prices (GET /suggestions). Accepting it arms a normal card. */
export interface Suggestion {
  id: string;
  tokenId: string;
  tokenSymbol: string;
  side: TradeSide;
  conditions: CardConditions;
  action: CardAction;
  /** The rule as a card sentence. */
  sentence: string;
  evidence: SuggestionEvidence;
  evidenceSentence: string;
  /** Accepted, but the token-allow signature is still missing: the card to resume. */
  waiting: { cardId: string; calls: Call[] } | null;
  createdAt: string;
  refreshedAt: string;
  expiresAt: string;
}

export interface SuggestionsResponse {
  suggestions: Suggestion[];
  /** When Alter last looked for this owner; null when it has not yet. */
  lastRunAt: string | null;
}
