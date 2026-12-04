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

export interface Status {
  network: string;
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

export interface CardRow extends CardDraft {
  id: string;
  status: "draft" | "armed" | "paused";
  sentence: string;
  tokenSymbol: string;
}

export type CompileResult =
  | { status: "ok"; card: CardDraft; sentence: string; tokenSymbol: string; notes: string[] }
  | { status: "questions"; questions: string[] };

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

export interface ProposalRow {
  id: string;
  cardId: string;
  reason: string;
  summary: string;
  currentSentence: string;
  proposedSentence: string;
}
