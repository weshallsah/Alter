import type { VaultCall } from "@alter/chain";

const ZERO = "0x0000000000000000000000000000000000000000";

/** A decision that sent something on-chain, with the card it came from. */
export interface DecisionLink {
  decisionId: number;
  event: "evaluated" | "approved" | "rejected";
  /** As stored: "payer@seconds.nanos" for an agent swap, the consensus timestamp for an approved ask. */
  txId: string;
  cardId: string;
  cardSentence: string;
}

export interface TokenMeta {
  symbol: string;
  decimals: number;
}

/** One vault call for the activity panel: what happened, in plain words, and which decision and card it belongs to. */
export interface HistoryItem {
  timestamp: string;
  at: string;
  txId: string | null;
  txUrl: string | null;
  fn: string;
  /** What the call did, in plain words. */
  label: string;
  /** "agent", "owner" or "other": who signed it. A scheduled call is the owner's approval of an agent ask. */
  by: "agent" | "owner" | "other";
  from: string;
  ok: boolean;
  error: string | null;
  scheduled: boolean;
  swap: { tokenOut: string; symbol: string; hbarIn: number; amountOut: number } | null;
  decision: { id: number; event: DecisionLink["event"]; cardId: string; cardSentence: string } | null;
}

/** "1796466130.469009787" to an ISO time. */
export const consensusIso = (ts: string) => new Date(Math.round(Number(ts) * 1000)).toISOString();

function labelOf(c: VaultCall, byOwnerSchedule: boolean): string {
  switch (c.fn) {
    case "swap":
      return "Agent swap";
    case "ownerSwap":
      return byOwnerSchedule ? "Approved ask: owner-signed swap (scheduled)" : "Owner swap";
    case "setAgent":
      return c.args[0] === ZERO ? "Agent revoked" : "Agent set";
    case "setPaused":
      return c.args[0] === "true" ? "Wallet paused" : "Wallet resumed";
    case "setLimits":
      return "Limits changed";
    case "setTokenAllowed":
      return c.args[1] === "true" ? "Token allowed" : "Token removed from allowlist";
    case "deposit":
      return "Deposit";
    case "withdraw":
      return "Withdraw HBAR";
    case "withdrawToken":
      return "Withdraw token";
    default:
      return `Call ${c.fn}`;
  }
}

/**
 * Join the vault's calls to the decisions that sent them. A decision stores either the
 * transaction ID (agent swap) or the consensus timestamp (approved ask), so both are tried.
 * Calls with no decision (owner actions) are kept, with `decision: null`. Pure.
 */
export function linkHistory(
  calls: VaultCall[],
  links: DecisionLink[],
  ids: { agent?: string | null; owner?: string | null },
  tokens: Map<string, TokenMeta>,
  txUrl: (txId: string) => string,
): HistoryItem[] {
  const byKey = new Map<string, DecisionLink>();
  for (const l of links) byKey.set(l.txId, l);
  return calls.map((c) => {
    const link = (c.txId ? byKey.get(c.txId) : undefined) ?? byKey.get(c.timestamp) ?? null;
    const by: HistoryItem["by"] = c.scheduled ? "owner" : c.from === ids.owner ? "owner" : c.from === ids.agent ? "agent" : "other";
    let swap: HistoryItem["swap"] = null;
    if (c.swap) {
      const meta = tokens.get(c.swap.tokenOut);
      swap = {
        tokenOut: c.swap.tokenOut,
        symbol: meta?.symbol ?? c.swap.tokenOut,
        hbarIn: Number(c.swap.amountIn) / 1e8,
        amountOut: meta ? Number(c.swap.amountOut) / 10 ** meta.decimals : Number(c.swap.amountOut),
      };
    }
    return {
      timestamp: c.timestamp,
      at: consensusIso(c.timestamp),
      txId: c.txId,
      txUrl: c.txId ? txUrl(c.txId) : null,
      fn: c.fn,
      label: labelOf(c, c.scheduled),
      by,
      from: c.from,
      ok: c.ok,
      error: c.error,
      scheduled: c.scheduled,
      swap,
      decision: link ? { id: link.decisionId, event: link.event, cardId: link.cardId, cardSentence: link.cardSentence } : null,
    };
  });
}
