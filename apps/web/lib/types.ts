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

/** GET /wallet: the agent's smart wallet (AlterVault), read from the contract and the mirror node. */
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

/** A token the vault allows, with its details from the mirror node. */
export interface LiveToken {
  tokenId: string;
  symbol: string;
  name: string;
  decimals: number;
}

/** GET /config: this deployment, from config and the chain. */
export interface AppConfig {
  network: string;
  hashscanUrl: string;
  mirrorUrl: string;
  vault: { id: string | null; address: string | null };
  demo: boolean;
  habit: { windowsMin: number[]; minDipPct: number; minTrades: number; maxExposurePct: number };
  warnings: string[];
  tokens: LiveToken[];
  tokensError: string | null;
}

export interface Status {
  network: string;
  demo: boolean;
  enforcement: string;
  approvalPath: string;
  ownerKeyInBackend: boolean;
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
    tokens: WalletToken[];
  } | null;
  agent: Account | null;
  owner: Account | null;
  topic: { topicId: string; url: string } | null;
  worker: {
    lastTickAt: string;
    secondsAgo: number;
    configured?: boolean;
    missing?: string[];
    armedCards?: number;
    /** Whether the vault's agent key is still the worker's: when revoked or handed to another account, no card is evaluated. */
    agentKey?: { state: "ours" | "revoked" | "other" | "unknown"; message?: string };
    lastError?: string | null;
    prices?: Record<string, { symbol: string; priceHbar: number }>;
  } | null;
  charter: Charter | null;
}

export interface CardConditions {
  priceChangePct: number;
  windowMin: number;
  minMinutesSinceLastTrade: number;
  maxExposurePct: number;
}

export interface CardDraft {
  sourceText: string;
  conditions: CardConditions;
  action: { tokenOut: string; sizeAmount: number };
}

/** POST /cards/compile. `assumptions`: values code filled in that the owner did not write. */
export type CompileResult =
  | { status: "ok"; card: CardDraft; sentence: string; tokenSymbol: string; assumptions: string[] }
  | { status: "questions"; questions: string[] };

export type CardStatus = "draft" | "armed" | "paused" | "rejected";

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
  /** "seeded-hidden": learned from seeded demo trades, which are shown only in demo mode. */
  evidenceSource: "recorded" | "habit" | "seeded-hidden" | null;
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
  intent: { amountIn: number; tokenOut: string; tokenOutSymbol: string | null; reason: string };
  card: { id: string; sentence: string };
}

export interface ApprovalRow {
  id: string;
  status: "pending" | "approved" | "rejected";
  scheduleId: string | null;
  scheduleUrl: string | null;
  createdAt: string;
  intent: { amountIn: number; tokenOut: string; tokenOutSymbol: string | null; reason: string };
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
  token: string;
  /** Negative: a drop. */
  medianDipPct: number;
  /** HBAR per buy. */
  medianSize: number;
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
  /** Arming is offered only for the owner's own account, on the configured network. */
  isOwner: boolean;
  source: "live" | "sample";
  label: string | null;
  note: string | null;
  period: { from: string; to: string };
  tradeCount: number;
  seededTradeCount: number;
  /** Demo mode: seeded and sample data are included (and labelled). Off: they are left out. */
  demo: boolean;
  /** Seeded demo trades left out because demo mode is off. */
  hiddenSeededCount: number;
  /** Supporting buys a habit needs (HABIT_MIN_TRADES). */
  minTrades: number;
  habits: FoundHabit[];
}

/** GET /wallet/history: one vault call read from the chain, linked to the decision and card that sent it. */
export interface ChainHistoryItem {
  timestamp: string;
  at: string;
  txId: string | null;
  txUrl: string | null;
  fn: string;
  label: string;
  by: "agent" | "owner" | "other";
  from: string;
  ok: boolean;
  error: string | null;
  scheduled: boolean;
  swap: { tokenOut: string; symbol: string; hbarIn: number; amountOut: number } | null;
  decision: { id: number; event: "evaluated" | "approved" | "rejected"; cardId: string; cardSentence: string } | null;
}

/** GET /metrics: the wallet's overall metrics. Counts and amounts only; no profit or return. */
export interface OverallMetrics {
  trades: { total: number; byAgent: number; ownerSigned: number };
  hbarSpent: number;
  tokens: {
    tokenId: string;
    symbol: string;
    trades: number;
    hbarSpent: number;
    acquired: number;
    averageBuyPriceHbar: number | null;
    currentPoolPriceHbar: number | null;
    holding: number;
    valueAtCurrentPoolPriceHbar: number | null;
  }[];
  capByDay: { day: string; agentSpentHbar: number; capHbar: number | null }[];
  asks: { asked: number; approved: number; rejected: number; pending: number };
  refusals: { reason: string; count: number }[];
  firstTradeAt: string | null;
  since: string | null;
}

/** A rule change the agent suggests for a card (GET /proposals). Only a proposal until the owner confirms it. */
export interface Proposal {
  id: string;
  cardId: string;
  cardStatus: string;
  change: { field: "action.sizeAmount"; from: number; to: number };
  reason: string;
  currentSentence: string;
  proposedSentence: string;
  createdAt: string;
}

/**
 * POST /chat. "agent" and "app" answers cite the records or help topics they come from;
 * "market" is a general explanation with no citation; "policy" points to the buttons that act;
 * "card" hands the owner's words to compile and confirm; "none" is "no record".
 */
export interface ChatAnswer {
  answer: string;
  kind?: "agent" | "app" | "market" | "policy" | "card" | "none";
  /** `href`: where on the page the record or button is. */
  citations: { ref: string; label: string; href?: string }[];
  /** The owner's words, when they asked for a card: built and confirmed in the chat or in Teach, never armed here. */
  cardRequest: string | null;
}
