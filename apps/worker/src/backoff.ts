/** The longest a refused card waits before it is evaluated again. */
export const MAX_BACKOFF_MIN = 30;

/** Least time between a card's trade that went through (or may have) and its next evaluation, whatever its own cooldown. */
export const MIN_GAP_AFTER_TRADE_MIN = 5;

/** Statuses of a trade that went through, or may have (its receipt was lost). */
export const TRADED_STATUSES = ["SUCCESS", "UNKNOWN"] as const;

/** True while a card is inside the minimum gap after its last trade. */
export const inTradeGap = (lastTradeAt: Date | null | undefined, now: Date) =>
  lastTradeAt != null && now.getTime() < lastTradeAt.getTime() + MIN_GAP_AFTER_TRADE_MIN * 60_000;

/** One of the card's own decisions ("evaluated" rows only), as stored. */
export interface PastDecision {
  verdict: "allow" | "ask" | "refuse";
  failedCheck: string | null;
  txId: string | null;
  txStatus: string | null;
  createdAt: Date;
}

/**
 * Why a decision counts as refused, or null if it does not. A Charter check that failed
 * gives its name; a trade the wallet contract rejected on-chain (for example after the
 * agent key was revoked), or one that could not be sent, gives "onchain_rejected".
 */
export function refusalReason(d: PastDecision): string | null {
  if (d.verdict === "refuse") return d.failedCheck ?? "refused";
  // UNKNOWN is a trade still to be settled, not a refusal: the trade gap covers it.
  if (d.verdict === "allow" && d.txStatus !== "SUCCESS" && d.txStatus !== "UNKNOWN") return "onchain_rejected";
  return null;
}

export interface Backoff {
  reason: string;
  /** Consecutive refusals for this reason, newest first. */
  streak: number;
  waitMin: number;
  until: Date;
}

/**
 * Back off a card that keeps being refused for the same reason: after the n-th refusal in
 * a row it waits base × 2^n minutes, at most MAX_BACKOFF_MIN. `base` is the card's own
 * cooldown (at least 1 minute). A different reason or a decision that was not refused
 * ends the streak. `recent` is newest first.
 */
export function refusalBackoff(recent: PastDecision[], cooldownMin: number): Backoff | null {
  const newest = recent[0];
  if (!newest) return null;
  const reason = refusalReason(newest);
  if (reason === null) return null;
  let streak = 0;
  for (const d of recent) {
    if (refusalReason(d) !== reason) break;
    streak++;
  }
  const base = Math.max(1, cooldownMin);
  const waitMin = Math.min(MAX_BACKOFF_MIN, base * 2 ** streak);
  return { reason, streak, waitMin, until: new Date(newest.createdAt.getTime() + waitMin * 60_000) };
}

/** True while the card should stay quiet because of a refusal backoff. */
export const backingOff = (b: Backoff | null, now: Date) => b !== null && now < b.until;
