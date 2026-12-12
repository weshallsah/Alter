import type { AgentEvent, AgentEventKind, CardEvalOutcome, CheckName, ErrorCategory, ReconcileWhat } from "@alter/core";
import { txUrl } from "@/lib/vault-calls";

/** A piece of a step's sentence: plain words, or an ID set in mono that may link to Basescan. */
export type Part = string | { id: string; label: string; href?: string };

export interface SentenceContext {
  /** Token symbol for an ID, when known. */
  symbolOf?: (tokenId: string) => string | undefined;
  /** The vault's limits, from the vault read of the same tick. */
  perTradeLimitEth?: number;
  dailyCapEth?: number;
}

export const KIND_LABEL: Record<AgentEventKind, string> = {
  tick_start: "Tick start",
  tick_end: "Tick end",
  lock: "Lock",
  price_read: "Price read",
  vault_read: "Vault read",
  card_eval: "Card check",
  charter_check: "Charter check",
  decision: "Decision",
  swap_sent: "Trade",
  reconcile: "Follow-up",
  error: "Error",
};

export const CHECK_LABEL: Record<CheckName, string> = {
  paused: "Paused",
  token_banned: "Banned stocks",
  token_allowlisted: "Allowed stocks",
  slippage: "Slippage",
  daily_cap: "Daily cap",
  per_trade_limit: "Per-trade limit",
};

const CATEGORY: Record<ErrorCategory, string> = { rpc: "RPC", swap: "trade", other: "other" };

/** 0.5 -> "0.5", 0.123456 -> "0.1235". */
export function num(n: number, digits = 4): string {
  return String(Number(n.toFixed(digits)));
}

/** −0.52% with a true minus sign. */
export function pct(n: number, signed = true): string {
  const text = `${num(Math.abs(n), 2)}%`;
  if (!signed || n === 0) return text;
  return `${n < 0 ? "−" : "+"}${text}`;
}

/** 3 -> "3 min", 90 -> "1.5 h", 1440 -> "1 day". */
export function minutes(m: number): string {
  if (m < 60) return `${num(m, 1)} min`;
  if (m < 1440) return `${num(m / 60, 1)} h`;
  const d = m / 1440;
  return `${num(d, 1)} ${d === 1 ? "day" : "days"}`;
}

/** A transaction hash as "0x6ad492…c5f9"; shorter text is left alone. */
export function shortTx(txId: string): string {
  return txId.length > 18 ? `${txId.slice(0, 10)}…${txId.slice(-4)}` : txId;
}

const tx = (txId: string): Part => ({ id: txId, label: shortTx(txId), href: txUrl(txId) });

const OUTCOME: Record<Exclude<CardEvalOutcome, "trigger" | "no_trigger">, (sym: string) => string> = {
  waiting_approval: (s) => `${s} card waits for your answer on an earlier ask`,
  trade_gap: (s) => `${s} just traded, so its cards wait a moment`,
  token_busy: (s) => `Another ${s} card acted on this move, so this one waits`,
  vault_cannot_sell: (s) => `Your vault was made before selling existed, so the ${s} sell card cannot sell. Upgrade it from the Dashboard`,
  vault_moving: (s) => `Your ${s} card waits while you move your funds into your new vault`,
  too_small: (s) => `The ${s} sale would be too small to be worth the fee, so it was skipped`,
  gas_capped: () => "Over today's fee allowance, so this card stays quiet",
  backing_off: (s) => `${s} card was refused again and again, so it is backing off`,
  revoked: () => "You revoked the agent's key, so this card stays quiet",
  no_price: (s) => `No ${s} price this tick, so the card was skipped`,
  no_vault: () => "No vault to trade from yet",
  no_charter: () => "No charter signed yet, so nothing can trade",
  charter_pending: () => "Your charter change is not on chain yet, so the card waits",
};

export const OUTCOME_LABEL: Record<CardEvalOutcome, string> = {
  trigger: "Trigger",
  no_trigger: "No trigger",
  waiting_approval: "Waits for you",
  trade_gap: "Just traded",
  token_busy: "Other card acted",
  vault_cannot_sell: "Vault can't sell",
  vault_moving: "Moving vaults",
  too_small: "Too small",
  gas_capped: "Fee cap",
  backing_off: "Backing off",
  revoked: "Key revoked",
  no_price: "No price",
  no_vault: "No vault",
  no_charter: "No charter",
  charter_pending: "Charter pending",
};

const RECONCILE: Record<ReconcileWhat, string> = {
  ask_executed: "You approved the ask; the trade went through",
  ask_expired: "The ask expired before you answered",
  ask_closed: "The ask closed",
  trade_settled: "A trade with an unknown result settled",
  orphan_recovered: "Recovered a trade left half done",
};

/** Plain words for a decision's rule; check names first, anything else with its underscores dropped. */
function ruleText(rule: string, sym: string, ctx: SentenceContext): string {
  switch (rule) {
    case "per_trade_limit":
      return ctx.perTradeLimitEth !== undefined ? `Over your ${num(ctx.perTradeLimitEth)} ETH per-trade limit` : "Over your per-trade limit";
    case "daily_cap":
      return ctx.dailyCapEth !== undefined ? `Over your ${num(ctx.dailyCapEth)} ETH daily cap` : "Over your daily cap";
    case "token_banned":
      return `${sym} is banned in your charter`;
    case "token_allowlisted":
      return `${sym} is not on your allowed list`;
    case "slippage":
      return "Slippage is over your charter's limit";
    case "paused":
      return "Your vault is paused";
    default:
      return rule.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  }
}

const VERB = { allow: "allow", ask: "ask", refuse: "refuse" } as const;

/** The step as a short plain sentence, built from its detail. */
export function describe(ev: AgentEvent, ctx: SentenceContext = {}): Part[] {
  const sym = (tokenId: string, hint?: string) => hint ?? ctx.symbolOf?.(tokenId) ?? tokenId;
  switch (ev.kind) {
    case "tick_start":
      return ["Tick started"];
    case "tick_end": {
      const d = ev.detail;
      if (ev.status === "skip") return ["Another worker held the lock, so this tick did nothing"];
      if (ev.status === "fail") return [`The tick failed${d.error ? ` (${CATEGORY[d.error]})` : ""} after ${d.durationMs} ms`];
      const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
      return [`Read ${plural(d.vaultsRead, "vault")}, checked ${plural(d.cardsEvaluated, "card")} · ${plural(d.triggers, "trigger")} · ${plural(d.decisions, "decision")}`];
    }
    case "lock":
      return [ev.detail.acquired ? "Took the worker lock" : "Another worker holds the lock"];
    case "price_read": {
      const d = ev.detail;
      const s = sym(d.tokenId, d.symbol);
      if (ev.status === "fail" || d.priceEth === undefined) return [`Could not read the ${s} price${d.category ? ` (${CATEGORY[d.category]})` : ""}`];
      return d.pool ? [`${s} is ${num(d.priceEth, 6)} ETH on pool `, { id: d.pool, label: d.pool }] : [`${s} is ${num(d.priceEth, 6)} ETH`];
    }
    case "vault_read": {
      const d = ev.detail;
      if (ev.status === "fail") return [`Could not read your vault${d.category ? ` (${CATEGORY[d.category]})` : ""}`];
      const bits = [d.balanceEth !== undefined ? `Your vault holds ${num(d.balanceEth)} ETH` : "Read your vault"];
      if (d.spentTodayEth !== undefined && d.dailyCapEth !== undefined) bits.push(`spent ${num(d.spentTodayEth)} of ${num(d.dailyCapEth)} ETH today`);
      if (d.paused) bits.push("paused");
      if (d.agentSet === false) bits.push("agent key revoked");
      return [bits.join(" · ")];
    }
    case "card_eval": {
      const d = ev.detail;
      const s = sym(d.tokenId);
      if (d.outcome !== "trigger" && d.outcome !== "no_trigger") return [OUTCOME[d.outcome](s)];
      const t = d.trigger;
      if (!t) return [`${s} ${d.outcome === "trigger" ? "· trigger" : "· no trigger"}`];
      if (t.changePct === null) return [`${s}: not enough prices in the last ${minutes(t.windowMin)} · no trigger`];
      const head = `${s} ${pct(t.changePct)} in ${minutes(t.windowMin)} · threshold ${pct(t.thresholdPct, false)}`;
      if (d.outcome === "trigger") return [`${head} · trigger`];
      if (t.pass && d.cooldown && !d.cooldown.pass) {
        const since = d.cooldown.minutesSince;
        return [`${head} · waiting out the ${minutes(d.cooldown.waitMin)} cooldown${since !== null ? ` (${num(since, 1)} min so far)` : ""}`];
      }
      if (t.pass && d.exposure && !d.exposure.pass) return [`${head} · ${s} is already ${d.exposure.pct === null ? "over" : pct(d.exposure.pct, false)} of your vault, over ${pct(d.exposure.maxPct, false)}`];
      return [`${head} · no trigger`];
    }
    case "charter_check": {
      const d = ev.detail;
      return [`${CHECK_LABEL[d.name]}: ${d.detail.replace(/\.$/, "")}`];
    }
    case "decision": {
      const d = ev.detail;
      const s = sym(d.tokenId);
      if (d.verdict === "allow") return [`Allowed: buy ${s} with ${num(d.amountEth)} ETH`];
      if (d.rule) return [`${ruleText(d.rule, s, ctx)} → ${VERB[d.verdict]}`];
      return [`${num(d.amountEth)} ETH of ${s} → ${VERB[d.verdict]}`];
    }
    case "swap_sent": {
      const d = ev.detail;
      if (ev.status === "fail") {
        const why = d.error ?? (d.category ? `${CATEGORY[d.category]} error` : d.txStatus ?? "not sent");
        return d.txId ? ["Trade failed ", tx(d.txId), ` ${why}`] : [`Trade failed: ${why}`];
      }
      if (!d.txId) return [`Trade for ${num(d.amountEth)} ETH sent`];
      if (ev.status === "skip") return ["Trade sent ", tx(d.txId), ` ${d.txStatus ?? "UNKNOWN"} · checking again later`];
      return ["Trade sent ", tx(d.txId), ` ${d.txStatus ?? "SUCCESS"}`];
    }
    case "reconcile": {
      const d = ev.detail;
      const out: Part[] = [RECONCILE[d.what]];
      if (d.txId) out.push(" ", tx(d.txId), d.txStatus ? ` ${d.txStatus}` : "");
      return out;
    }
    case "error": {
      const d = ev.detail;
      const head = `${CATEGORY[d.category].replace(/^./, (c) => c.toUpperCase())} error in ${d.where.replace(/_/g, " ")}`;
      return [d.message ? `${head}: ${d.message}` : head];
    }
  }
}

/** The sentence as one string, IDs as shown. */
export function describeText(ev: AgentEvent, ctx?: SentenceContext): string {
  return describe(ev, ctx)
    .map((p) => (typeof p === "string" ? p : p.label))
    .join("");
}
