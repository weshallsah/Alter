// STUB (stage 3 gate). Exit plan: take profit and stop loss lines against what the owner paid.
// The contract is docs/exits/contract.md §2.2 and §2.7–2.10. Stage 4 replaces every body below.
// Constants carry their contract values; every function throws until built.
import type { CardConditions } from "./schemas.js";

/** Stage 4 moves this to schemas.ts (`ExitLegNameSchema`) and imports it from there. */
type ExitLegName = "take_profit" | "stop_loss";

const notBuilt = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

// ---------- §2.2 constants and small helpers ----------

export const EXIT_POOL_FEE_PCT = 0.3;
export const EXIT_FEE_KEEP = 0.997;
export const EXIT_TP_EXTRA_PCT = 0.5;
export const EXIT_TP_MIN_PCT = 1;
export const EXIT_MAX_LINE_PCT = 50;
export const EXIT_SL_PER_MOVE = 1.5;
export const EXIT_DEFAULT_TP_PCT = 4;
export const EXIT_DEFAULT_SL_PCT = 6;
export const EXIT_MIN_WINDOWS = 6;
export const EXIT_WINDOW_MIN = 240;
export const EXIT_DEFAULT_SELL_PCT = 25;
export const EXIT_EPS = 1e-9;
/** §3.4: a latched take profit clears only when spot is this % under min(line, the spot its own sale left). */
export const EXIT_CLEAR_MARGIN_PCT = 0.5;

/** max(1, round2(0.3 + bps/100 + 0.5)); null bps counts as 0. */
export function takeProfitFloorPct(_maxSlippageBps: number | null): number {
  return notBuilt("takeProfitFloorPct");
}
/** ETH, 3 significant figures, never exponent form: 7.552116 → "7.55", 0.00001071 → "0.0000107". */
export function formatEthPrice(_n: number): string {
  return notBuilt("formatEthPrice");
}
/** Raw units → whole tokens, trailing zeros trimmed, no thousands separators: (1152231n, 8) → "0.01152231". */
export function formatTokenUnits(_raw: bigint, _decimals: number): string {
  return notBuilt("formatTokenUnits");
}
/** 0.997·u·Re/(Rt + 0.997·u), whole units. */
export function quoteSellEth(_units: number, _pool: { ethReserve: number; tokenReserve: number }): number {
  return notBuilt("quoteSellEth");
}
/** Rt·(0.997/(1−L) − 1)/0.997 with L = bps/10000; 0 when L ≤ 0.003. */
export function maxSellUnits(_pool: { ethReserve: number; tokenReserve: number }, _maxSlippageBps: number): number {
  return notBuilt("maxSellUnits");
}
/** The FIFO loop of habits.ts takeProfitPct, shared. Mutates lots. */
export function fifoTake(_lots: { qty: number; price: number }[], _qty: number): { qty: number; cost: number } {
  return notBuilt("fifoTake");
}

// ---------- §2.7 vault events and openLots ----------

interface EvBase {
  blockNumber: bigint;
  logIndex: number;
  txHash: string;
}
export type ExitVaultEvent =
  | (EvBase & { kind: "swapped"; tokenOut: string; amountIn: bigint; amountOut: bigint })
  | (EvBase & { kind: "sold"; tokenIn: string; amountIn: bigint; ethOut: bigint })
  | (EvBase & { kind: "withdrawn"; token: string; amount: bigint })
  | (EvBase & { kind: "allowed"; token: string; allowed: boolean });

/** Stored vault_events rows (args as decimal strings, checksummed or lower-case addresses) → ExitVaultEvent[]. */
export function exitEventsFromRows(
  _rows: { blockNumber: bigint | string | number; logIndex: number; txHash: string; kind: string; args: Record<string, unknown> }[],
): ExitVaultEvent[] {
  return notBuilt("exitEventsFromRows");
}

export interface Lot {
  units: bigint;
  costWei: bigint;
  txHash: string;
}
export type HoldingStatus = "ok" | "none" | "missing_units" | "unknown_cost";
export interface OpenLots {
  lots: Lot[];
  fifoUnits: bigint;
  remainingCostWei: bigint;
  heldUnits: bigint;
  knownUnits: bigint;
  unknownCostUnits: bigint;
  missingUnits: bigint;
  avgCostWeiPerWhole: bigint | null;
  avgCostEth: number | null;
  lastBuy: { block: string; logIndex: number } | null;
  status: HoldingStatus;
}
export function openLots(_events: ExitVaultEvent[], _token: string, _opts: { decimals: number; balance?: bigint }): OpenLots {
  return notBuilt("openLots");
}

// ---------- §2.8 usualSellPct ----------

export interface UsualSell {
  pct: number;
  sells: number;
}
export function usualSellPct(_events: ExitVaultEvent[], _token: string): UsualSell | null {
  return notBuilt("usualSellPct");
}

// ---------- §2.9 typicalMovePct and exitLines ----------

export interface MovePoint {
  at: string;
  price: number;
  txHash: string | null;
}
export interface TypicalMove {
  medianPct: number;
  windows: number;
  from: string;
  to: string;
}
export function typicalMovePct(_points: MovePoint[], _ownTxHashes: ReadonlySet<string>, _opts?: { windowMin?: number }): TypicalMove | null {
  return notBuilt("typicalMovePct");
}
export function exitLines(
  _move: TypicalMove | null,
  _maxSlippageBps: number | null,
): { takeProfitPct: number; stopLossPct: number; floorPct: number; basis: "measured" | "default" } {
  return notBuilt("exitLines");
}

// ---------- §2.10 exitPlan ----------

export interface ExitPlanInput {
  tokenId: string;
  tokenSymbol: string;
  decimals: number;
  events: ExitVaultEvent[];
  balance: bigint;
  move: TypicalMove | null;
  pool: { ethReserve: number; tokenReserve: number };
  charter: { bannedTokens: string[]; maxTradeAmount: number; maxSlippageBps: number } | null;
  legs?: ExitLegName[];
  edits?: { takeProfitPct?: number; stopLossPct?: number; sellPct?: number };
}
export interface ExitLeg {
  leg: ExitLegName;
  linePct: number;
  lineEth: number;
  sellPct: number;
  minSellPct: number;
  shareFrom: "usual" | "default" | "edit";
  adjusted: "floor" | "all" | "slippage" | null;
  sellUnits: string;
  saleEth: number;
  quoteEthPerToken: number;
  asks: boolean;
  pastLine: boolean;
  card: {
    sourceText: string;
    conditions: CardConditions;
    action: { side: "sell"; tokenOut: string; sellPct: number };
    exit: { leg: ExitLegName };
  };
  sentence: string;
  notes: string[];
}
export interface ExitPlan {
  tokenId: string;
  tokenSymbol: string;
  decimals: number;
  heldUnits: string;
  knownUnits: string;
  unknownCostUnits: string;
  avgCostEth: number;
  priceEth: number;
  vsCostPct: number;
  basis: "measured" | "default";
  move: TypicalMove | null;
  floorPct: number;
  usualSell: UsualSell | null;
  legs: ExitLeg[];
  dropped: { leg: ExitLegName; reason: string }[];
  pastLine: ExitLegName | null;
  notes: string[];
  sentence: string;
  lastBuy: { block: string; logIndex: number };
}
/** cost_pending never comes from exitPlan: the api gives it while the vault's withdrawals are not scanned (§4.1). */
export type ExitNoneReason = "banned" | "no_holding" | "missing_units" | "unknown_cost" | "no_legs" | "no_price" | "cost_pending";
export type ExitPlanResult = { plan: ExitPlan } | { plan: null; code: ExitNoneReason; reason: string };

export function exitPlan(_input: ExitPlanInput): ExitPlanResult {
  return notBuilt("exitPlan");
}
/** The four bound messages of §2.10, in order; shared by exitEditIssues and POST /cards/:id/edit. */
export function exitBoundIssues(_edits: { takeProfitPct?: number; stopLossPct?: number; sellPct?: number } | undefined, _floorPct: number): string[] {
  return notBuilt("exitBoundIssues");
}
export function exitEditIssues(_edits: ExitPlanInput["edits"], _plan: ExitPlan, _arming: ExitLegName[]): string[] {
  return notBuilt("exitEditIssues");
}
export function exitNoneText(
  _code: ExitNoneReason,
  _ctx: { symbol: string; decimals: number; lots?: OpenLots; dropped?: string[] },
): string {
  return notBuilt("exitNoneText");
}
