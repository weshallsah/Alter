// STUB (stage 3): signatures from docs/watch/contract.md §9. Stage 7 implements. Pure: no I/O, no clock.
const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export const FOLLOW_MAX_STEP_PCT = 2;
export const FOLLOW_MIN_GAP_PCT = 0.25;
export const FOLLOW_FORCE_STEP_PCT = 0.5;
export const MOVER_MIN_ETH_WEI = 5_000_000_000_000_000n;
export const SESSION_CAP_WEI = 2_000_000_000_000_000n;
export const REAL_MAX_AGE_MS = 300_000;
export const ALLOWANCE_SHORT_REASON = "allowance short: run market-mover.ts --approve first";
export const PAUSED_REASON = "paused: another mover run holds MOVER_LOCK";

export interface PoolView {
  reserveEth: bigint;
  reserveToken: bigint;
}
export function poolPrice(_p: PoolView): number {
  return ni("poolPrice");
}
export interface Anchor {
  session: string;
  anchorPool: number;
  anchorReal: number;
}
export function anchorFor(_prev: Anchor | null, _at: { session: string; poolPrice: number; previousClose: number }): Anchor {
  return ni("anchorFor");
}
/** One pool's state for one session, persisted in follower_sessions so a restart keeps the anchor and the spend. */
export interface FollowSession {
  tokenId: string;
  session: string;
  anchorPool: number;
  anchorReal: number;
  spentWei: bigint;
}
/** stored when it is this token's row for at.session (a restart mid-session); else a fresh session:
 *  anchorPool = at.poolPrice, anchorReal = at.previousClose, spentWei = 0n. */
export function resumeSession(_stored: FollowSession | null, _at: { tokenId: string; session: string; poolPrice: number; previousClose: number }): FollowSession {
  return ni("resumeSession");
}
/** The session after a sent step: a buy adds its ethIn to spentWei; a sell or a skip leaves it unchanged. */
export function afterStep(_s: FollowSession, _step: Step): FollowSession {
  return ni("afterStep");
}
/** { session, anchorPool, anchorReal } of a session, for followStep. */
export function anchorOf(_s: FollowSession): Anchor {
  return ni("anchorOf");
}
export interface RealPrice {
  price: number;
  source: "yahoo" | "chainlink";
}
export function pickRealPrice(
  _now: Date,
  _yahoo: { price: number; at: string } | null,
  _chainlink: { price: number; paused: boolean; stale: boolean } | null,
): RealPrice | null {
  return ni("pickRealPrice");
}
export interface StepInput {
  marketOpen: boolean;
  force: boolean;
  pool: PoolView;
  real: RealPrice | null;
  anchor: Anchor | null;
  moverEthWei: bigint;
  moverTokenUnits: bigint;
  spentThisSessionWei: bigint;
  maxStepPct?: number;
  /** The mover's token allowance to the router; undefined = not checked. A sell needing more → skip, ALLOWANCE_SHORT_REASON. */
  allowanceUnits?: bigint;
}
export interface Step {
  action: "buy" | "sell" | "skip";
  target: number | null;
  gapPct: number | null;
  stepPct: number;
  ethIn?: bigint;
  tokenIn?: bigint;
  reason?: string;
  lowFloat?: boolean;
}
export function followStep(_i: StepInput): Step {
  return ni("followStep");
}
export function applyStep(_pool: PoolView, _step: Step): PoolView {
  return ni("applyStep");
}
export interface ReplayResult {
  ticks: number;
  steps: number;
  meanTrackingErrPct: number;
  maxTrackingErrPct: number;
}
export function replay(
  _bars: readonly { at: string; close: number; session: string }[],
  _start: PoolView,
  _previousClose: number,
  _opts?: { maxStepPct?: number; moverEthWei?: bigint },
): ReplayResult {
  return ni("replay");
}
export type FollowArgs =
  | { mode: "follow"; dryRun: boolean }
  | { mode: "force"; symbol: string | null; dryRun: boolean }
  | { mode: "approve"; symbol: string | null; dryRun: boolean }
  | { mode: "replay"; date: string }
  | { mode: "manual" };
/** FOLLOW_DRY_RUN=1 in env sets dryRun for follow, force and approve (compose sets it; argv --dry-run does the same). */
export function parseFollowArgs(_argv: readonly string[], _env?: { FOLLOW_DRY_RUN?: string }): FollowArgs | { error: string } {
  return ni("parseFollowArgs");
}
export function withMoverLock<T>(
  _lock: { tryLock(): Promise<boolean>; unlock(): Promise<void> },
  _touch: () => void,
  _log: (line: string) => void,
  _run: () => Promise<T>,
): Promise<{ paused: true } | { paused: false; value: T }> {
  return ni("withMoverLock");
}
