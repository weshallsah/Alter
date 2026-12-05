/** The longest a refused card waits before it is evaluated again. */
export const MAX_BACKOFF_MIN = 30;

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
  if (d.verdict === "allow" && d.txStatus !== "SUCCESS") return "onchain_rejected";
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
 * a row it waits base × 2^n minutes, at most `maxMin` (WORKER_MAX_BACKOFF_MIN, default MAX_BACKOFF_MIN). `base` is the card's own
 * cooldown (at least 1 minute). A different reason or a decision that was not refused
 * ends the streak. `recent` is newest first.
 */
export function refusalBackoff(recent: PastDecision[], cooldownMin: number, maxMin: number = MAX_BACKOFF_MIN): Backoff | null {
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
  const waitMin = Math.min(Math.max(1, maxMin), base * 2 ** streak);
  return { reason, streak, waitMin, until: new Date(newest.createdAt.getTime() + waitMin * 60_000) };
}

/** True while the card should stay quiet because of a refusal backoff. */
export const backingOff = (b: Backoff | null, now: Date) => b !== null && now < b.until;
