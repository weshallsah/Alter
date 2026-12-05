import type { VaultLimits, VaultSwap } from "@alter/chain";
import { consensusIso } from "./chain-history.js";

/** A decision row, as much as the overall metrics need. */
export interface MetricsDecision {
  event: "evaluated" | "approved" | "rejected";
  verdict: "allow" | "ask" | "refuse";
  failedCheck: string | null;
  txId: string | null;
  txStatus: string | null;
  createdAt: Date;
}

export interface TokenFacts {
  symbol: string;
  decimals: number;
  /** HBAR per token in the pool now; null when the pool cannot be read. */
  poolPriceHbar: number | null;
  /** What the vault holds now, in token units. */
  holding: number;
}

/**
 * What the agent's wallet has done, in counts and amounts. Deliberately no profit, return or
 * comparison with any strategy: the average buy price and the current pool price are shown
 * side by side, and holdings are valued only "at current pool price".
 */
export interface OverallMetrics {
  /** Successful swaps out of the vault (Swapped events). */
  trades: { total: number; byAgent: number; /** Owner-signed ownerSwap calls: approved asks, and any the owner made directly. */ ownerSigned: number };
  /** HBAR that went into those swaps. */
  hbarSpent: number;
  tokens: {
    tokenId: string;
    symbol: string;
    trades: number;
    hbarSpent: number;
    acquired: number;
    /** HBAR spent / tokens acquired, over every swap. */
    averageBuyPriceHbar: number | null;
    currentPoolPriceHbar: number | null;
    holding: number;
    /** holding × current pool price. Not realised, not a sale price. */
    valueAtCurrentPoolPriceHbar: number | null;
  }[];
  /** Agent spend per UTC day (what the contract counts against the cap) and the cap in force at the end of that day. */
  capByDay: { day: string; agentSpentHbar: number; capHbar: number | null }[];
  asks: { asked: number; approved: number; rejected: number; pending: number };
  /** Refused by the agent's checks (by failed check) or rejected by the contract ("onchain_rejected"). */
  refusals: { reason: string; count: number }[];
  firstTradeAt: string | null;
  /** Asks and refusals count from here: the vault's first event (its deployment). Earlier decisions were for another vault. */
  since: string | null;
}

const tsNum = (ts: string) => Number(ts);
const utcDay = (ts: string) => consensusIso(ts).slice(0, 10);

/** The cap in force at `ts`: the latest LimitsSet at or before it. */
function capAt(limits: VaultLimits[], ts: number): number | null {
  let cap: bigint | null = null;
  let at = -Infinity;
  for (const l of limits) {
    const t = tsNum(l.timestamp);
    if (t <= ts && t >= at) {
      at = t;
      cap = l.dailyCap;
    }
  }
  return cap === null ? null : Number(cap) / 1e8;
}

/** Pure: everything is passed in. */
export function overallMetrics(input: {
  swaps: VaultSwap[];
  limits: VaultLimits[];
  decisions: MetricsDecision[];
  pendingAsks: number;
  tokens: Map<string, TokenFacts>;
  /** Consensus timestamp of the vault's first event; decisions before it are left out. */
  vaultSince?: string | null;
}): OverallMetrics {
  const { swaps, limits, tokens } = input;
  const sinceMs = input.vaultSince ? Number(input.vaultSince) * 1000 : null;
  const decisions = sinceMs === null ? input.decisions : input.decisions.filter((d) => d.createdAt.getTime() >= sinceMs);
  const perToken = new Map<string, { trades: number; tinybar: bigint; raw: bigint }>();
  const perDay = new Map<string, { tinybar: bigint; lastTs: number }>();
  let byAgent = 0;
  let tinybar = 0n;
  for (const s of swaps) {
    tinybar += s.amountIn;
    const t = perToken.get(s.tokenOut) ?? { trades: 0, tinybar: 0n, raw: 0n };
    t.trades++;
    t.tinybar += s.amountIn;
    t.raw += s.amountOut;
    perToken.set(s.tokenOut, t);
    if (!s.byOwner) {
      byAgent++;
      const day = utcDay(s.timestamp);
      const d = perDay.get(day) ?? { tinybar: 0n, lastTs: 0 };
      d.tinybar += s.amountIn;
      d.lastTs = Math.max(d.lastTs, tsNum(s.timestamp));
      perDay.set(day, d);
    }
  }

  const tokenIds = new Set([...perToken.keys(), ...[...tokens].filter(([, f]) => f.holding > 0).map(([id]) => id)]);
  const tokenRows = [...tokenIds].map((tokenId) => {
    const t = perToken.get(tokenId) ?? { trades: 0, tinybar: 0n, raw: 0n };
    const facts = tokens.get(tokenId);
    const decimals = facts?.decimals ?? 0;
    const acquired = Number(t.raw) / 10 ** decimals;
    const hbarSpent = Number(t.tinybar) / 1e8;
    const price = facts?.poolPriceHbar ?? null;
    const holding = facts?.holding ?? 0;
    return {
      tokenId,
      symbol: facts?.symbol ?? tokenId,
      trades: t.trades,
      hbarSpent,
      acquired,
      averageBuyPriceHbar: acquired > 0 ? hbarSpent / acquired : null,
      currentPoolPriceHbar: price,
      holding,
      valueAtCurrentPoolPriceHbar: price === null ? null : holding * price,
    };
  });

  const capByDay = [...perDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, d]) => {
      // The cap in force at the end of that day (or now, for today).
      const endOfDay = Date.parse(`${day}T23:59:59.999Z`) / 1000;
      return { day, agentSpentHbar: Number(d.tinybar) / 1e8, capHbar: capAt(limits, endOfDay) };
    });

  const refusals = new Map<string, number>();
  let asked = 0;
  let approved = 0;
  let rejected = 0;
  for (const d of decisions) {
    if (d.event === "approved") approved++;
    else if (d.event === "rejected") rejected++;
    else if (d.verdict === "ask") asked++;
    else if (d.verdict === "refuse") {
      const reason = d.failedCheck ?? "unknown";
      refusals.set(reason, (refusals.get(reason) ?? 0) + 1);
    } else if (d.verdict === "allow" && d.txStatus && d.txStatus !== "SUCCESS") {
      refusals.set("onchain_rejected", (refusals.get("onchain_rejected") ?? 0) + 1);
    }
  }

  const first = swaps.reduce<string | null>((min, s) => (min === null || tsNum(s.timestamp) < tsNum(min) ? s.timestamp : min), null);
  return {
    trades: { total: swaps.length, byAgent, ownerSigned: swaps.length - byAgent },
    hbarSpent: Number(tinybar) / 1e8,
    tokens: tokenRows,
    capByDay,
    asks: { asked, approved, rejected, pending: input.pendingAsks },
    refusals: [...refusals].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    firstTradeAt: first ? consensusIso(first) : null,
    since: input.vaultSince ? consensusIso(input.vaultSince) : null,
  };
}
