import type { CardEvidence, Habit, ReplayReport, Trade, Verdict } from "@alter/core";

/** One row of the decisions table, joined to its card. */
export interface DecisionEvent {
  cardId: string;
  /** "settled" rows carry the late result of an "evaluated" trade stored as UNKNOWN. */
  event: "evaluated" | "approved" | "rejected" | "settled";
  verdict: Verdict;
  /** The trade's status when the row carries it; an allowed trade that did not succeed was refused by the vault. */
  txStatus?: string | null;
  /** Ties a "settled" row to its "evaluated" row. */
  intentId?: string;
  createdAt: Date | string;
}

/** A trade whose receipt was lost: still pending until a "settled" row gives its result. */
export const TX_STATUS_UNKNOWN = "UNKNOWN";

/** The verdict as it played out: an allowed trade the vault contract rejected (say, after the agent key was revoked) counts as refused; a pending one stays allowed. */
export function shownVerdict(e: Pick<DecisionEvent, "event" | "verdict" | "txStatus">): Verdict {
  if (e.event === "evaluated" && e.verdict === "allow" && e.txStatus !== undefined && e.txStatus !== "SUCCESS" && e.txStatus !== TX_STATUS_UNKNOWN) {
    return "refuse";
  }
  return e.verdict;
}

/** Each UNKNOWN trade takes the status of its "settled" row, and the settled rows themselves are dropped. */
export function settleEvents<T extends DecisionEvent>(rows: T[]): T[] {
  const settled = new Map<string, string | null | undefined>();
  for (const r of rows) if (r.event === "settled" && r.intentId) settled.set(r.intentId, r.txStatus);
  return rows
    .filter((r) => r.event !== "settled")
    .map((r) =>
      r.event === "evaluated" && r.txStatus === TX_STATUS_UNKNOWN && r.intentId && settled.has(r.intentId) ? { ...r, txStatus: settled.get(r.intentId) } : r,
    );
}

/**
 * What a card has done, counted from the decisions table. Operational counts only:
 * how often it fired and what happened next. Nothing here is a price, profit or loss.
 */
export interface CardMetrics {
  /** Times the card's conditions matched and the agent evaluated an intent. */
  fires: number;
  /** Fires the Charter allowed: the agent swapped on its own. */
  allowed: number;
  /** Fires above the per-trade limit: the agent asked the owner. */
  asked: number;
  /** Asks the owner signed. */
  approved: number;
  /** Asks the owner turned down. */
  rejected: number;
  /** Fires the Charter refused: no transaction was sent. */
  refused: number;
  /** When the card last fired, or null if it never has. */
  lastFiredAt: string | null;
}

export const emptyMetrics = (): CardMetrics => ({
  fires: 0,
  allowed: 0,
  asked: 0,
  approved: 0,
  rejected: 0,
  refused: 0,
  lastFiredAt: null,
});

export function cardMetrics(rows: DecisionEvent[]): Map<string, CardMetrics> {
  const out = new Map<string, CardMetrics>();
  for (const r of settleEvents(rows)) {
    const m = out.get(r.cardId) ?? emptyMetrics();
    out.set(r.cardId, m);
    if (r.event === "approved") m.approved++;
    else if (r.event === "rejected") m.rejected++;
    else {
      m.fires++;
      const verdict = shownVerdict(r);
      if (verdict === "allow") m.allowed++;
      else if (verdict === "ask") m.asked++;
      else m.refused++;
      const at = new Date(r.createdAt).toISOString();
      if (m.lastFiredAt === null || at > m.lastFiredAt) m.lastFiredAt = at;
    }
  }
  return out;
}

/** The evidence of a habit card at the moment it is armed: its trades and the replay of the card as armed. */
export function evidenceAtArm(evidence: Pick<Trade, "ts">[], backtest: ReplayReport | null): CardEvidence | null {
  if (evidence.length === 0) return null;
  const times = evidence.map((t) => new Date(t.ts).toISOString()).sort();
  return {
    supportingTrades: evidence.length,
    from: times[0]!,
    to: times[times.length - 1]!,
    lastObserved: times[times.length - 1]!,
    backtest: backtest
      ? { fired: backtest.fired, matched: backtest.coincided, extra: backtest.extra, missed: backtest.missed, realTrades: backtest.realTrades }
      : null,
  };
}

/** Hedera transaction ID ("0.0.1@1700000000.000000001" or the mirror's "0.0.1-1700000000-000000001") to its valid-start time. */
export function txIdTime(txId: string): string | null {
  const m = /^\d+\.\d+\.\d+[@-](\d+)[.-](\d+)$/.exec(txId);
  if (!m) return null;
  return new Date(Number(m[1]) * 1000 + Math.floor(Number(m[2]!.padEnd(9, "0")) / 1e6)).toISOString();
}

/**
 * For habit cards armed before evidence was stored: the trade count and window from the
 * stored habit (a transaction's valid-start time is within seconds of the trade). No backtest:
 * it was not recorded when the card was armed.
 */
export function evidenceFromHabit(habit: Habit): CardEvidence | null {
  return evidenceAtArm(
    habit.evidenceTxIds.map(txIdTime).filter((t): t is string => t !== null).map((ts) => ({ ts })),
    null,
  );
}
