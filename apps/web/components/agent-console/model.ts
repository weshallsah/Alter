import type { AgentEvent, AgentEventKind, Verdict } from "@alter/core";
import type { SentenceContext } from "./sentence";

export type Range = "1h" | "24h";
export const RANGE_MS: Record<Range, number> = { "1h": 3_600_000, "24h": 86_400_000 };

export type EventOf<K extends AgentEventKind> = Extract<AgentEvent, { kind: K }>;
export const isKind = <K extends AgentEventKind>(kind: K) => (e: AgentEvent): e is EventOf<K> => e.kind === kind;

/** The order a tick's steps happen in; follow-ups and errors sit where their id puts them. */
export const STEP_ORDER: AgentEventKind[] = [
  "tick_start",
  "lock",
  "price_read",
  "vault_read",
  "card_eval",
  "charter_check",
  "decision",
  "swap_sent",
  "schedule_created",
  "schedule_deleted",
  "hcs_write",
  "hcs_retry",
  "reconcile",
  "error",
  "tick_end",
];

export interface Tick {
  tickId: string;
  /** Newest id in the tick, for ordering ticks. */
  topId: number;
  at: string;
  /** Steps oldest first. */
  steps: AgentEvent[];
  end: EventOf<"tick_end"> | null;
  durationMs: number | null;
  status: "ok" | "skip" | "fail";
  /** Any step failed. */
  failed: boolean;
  decision: EventOf<"decision"> | null;
  triggers: number;
  cards: number;
}

const rank = (k: AgentEventKind) => STEP_ORDER.indexOf(k);

/** Something broke: a failed step or an error. A charter check that does not pass is a refusal, not a fault. */
export const isProblem = (e: AgentEvent) => e.kind === "error" || (e.status === "fail" && e.kind !== "charter_check");

/** Events grouped by tick, newest tick first, steps in the order they ran. */
export function groupTicks(events: AgentEvent[]): Tick[] {
  const by = new Map<string, AgentEvent[]>();
  for (const e of events) {
    const list = by.get(e.tickId);
    if (list) list.push(e);
    else by.set(e.tickId, [e]);
  }
  const ticks: Tick[] = [];
  for (const [tickId, list] of by) {
    // Ids follow the order the worker wrote them; tick_start and tick_end pin the ends.
    const steps = [...list].sort((a, b) => {
      const pin = (e: AgentEvent) => (e.kind === "tick_start" ? -1 : e.kind === "tick_end" ? 1 : 0);
      return pin(a) - pin(b) || a.id - b.id;
    });
    const end = (steps.find(isKind("tick_end")) as EventOf<"tick_end"> | undefined) ?? null;
    const failed = steps.some(isProblem);
    const first = steps[0]!;
    ticks.push({
      tickId,
      topId: Math.max(...steps.map((s) => s.id)),
      at: first.at,
      steps,
      end,
      durationMs: end ? end.detail.durationMs : null,
      status: end ? end.status : failed ? "fail" : "ok",
      failed,
      decision: (steps.find(isKind("decision")) as EventOf<"decision"> | undefined) ?? null,
      triggers: steps.filter((s) => s.kind === "card_eval" && s.detail.outcome === "trigger").length,
      cards: steps.filter((s) => s.kind === "card_eval").length,
    });
  }
  return ticks.sort((a, b) => b.topId - a.topId);
}

/** Context for a tick's sentences: its vault limits, token symbols, the HCS topic. */
export function tickContext(tick: Tick, base: SentenceContext): SentenceContext {
  const vault = tick.steps.find(isKind("vault_read"));
  return {
    ...base,
    perTradeLimitHbar: vault?.detail.perTradeLimitHbar ?? base.perTradeLimitHbar,
    dailyCapHbar: vault?.detail.dailyCapHbar ?? base.dailyCapHbar,
  };
}

/** Token symbols seen in price reads. */
export function symbolsFrom(events: AgentEvent[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of events) if (e.kind === "price_read" && e.detail.symbol) out[e.detail.tokenId] ??= e.detail.symbol;
  return out;
}

/* ---------- Filters ---------- */

export const FILTERS = [
  { id: "tick", label: "Tick", kinds: ["tick_start", "tick_end", "lock"] },
  { id: "price", label: "Prices", kinds: ["price_read"] },
  { id: "vault", label: "Vault", kinds: ["vault_read"] },
  { id: "card", label: "Cards", kinds: ["card_eval"] },
  { id: "charter", label: "Charter", kinds: ["charter_check"] },
  { id: "decision", label: "Decisions", kinds: ["decision"] },
  { id: "trade", label: "Trades", kinds: ["swap_sent", "schedule_created", "schedule_deleted"] },
  { id: "hcs", label: "HCS", kinds: ["hcs_write", "hcs_retry"] },
  { id: "follow", label: "Follow-ups", kinds: ["reconcile"] },
  { id: "error", label: "Errors", kinds: ["error"] },
] as const satisfies readonly { id: string; label: string; kinds: readonly AgentEventKind[] }[];
export type FilterId = (typeof FILTERS)[number]["id"];


/** The ticks to show, each with only the steps that pass the filters; ticks left with no step are dropped. */
export function filterTicks(ticks: Tick[], off: ReadonlySet<FilterId>, errorsOnly: boolean): Tick[] {
  if (off.size === 0 && !errorsOnly) return ticks;
  const hidden = new Set<AgentEventKind>(FILTERS.filter((f) => off.has(f.id)).flatMap((f) => [...f.kinds]));
  const out: Tick[] = [];
  for (const t of ticks) {
    const steps = t.steps.filter((s) => !hidden.has(s.kind) && (!errorsOnly || isProblem(s)));
    if (steps.length) out.push(steps.length === t.steps.length ? t : { ...t, steps });
  }
  return out;
}

/* ---------- Timeline ---------- */

export interface TickBar {
  tickId: string;
  at: string;
  ms: number;
  status: "ok" | "skip" | "fail";
  /** Time per kind of step in this tick, when its steps are in the buffer. */
  breakdown: { kind: AgentEventKind; ms: number; count: number }[];
  detail: EventOf<"tick_end">["detail"];
}

/** The latest `n` ticks, oldest first, from tick_end events, with their step times from the buffer. */
export function tickBars(tickEnds: AgentEvent[], buffer: AgentEvent[], n = 60): TickBar[] {
  const ends = dedupe(tickEnds.filter(isKind("tick_end")))
    .sort((a, b) => b.id - a.id)
    .slice(0, n)
    .reverse();
  const want = new Set(ends.map((e) => e.tickId));
  const steps = new Map<string, Map<AgentEventKind, { ms: number; count: number }>>();
  for (const e of buffer) {
    if (!want.has(e.tickId) || e.ms === null || e.kind === "tick_end" || e.kind === "tick_start") continue;
    const m = steps.get(e.tickId) ?? new Map();
    const cur = m.get(e.kind) ?? { ms: 0, count: 0 };
    m.set(e.kind, { ms: cur.ms + e.ms, count: cur.count + 1 });
    steps.set(e.tickId, m);
  }
  return ends.map((e) => ({
    tickId: e.tickId,
    at: e.at,
    ms: e.detail.durationMs,
    status: e.status,
    detail: e.detail,
    breakdown: [...(steps.get(e.tickId) ?? new Map<AgentEventKind, { ms: number; count: number }>())]
      .map(([kind, v]) => ({ kind, ...v }))
      .sort((a, b) => rank(a.kind) - rank(b.kind)),
  }));
}

export function dedupe<T extends { id: number }>(list: T[]): T[] {
  const seen = new Set<number>();
  return list.filter((e) => !seen.has(e.id) && (seen.add(e.id), true));
}

/* ---------- Decision mix ---------- */

export interface DecisionBucket {
  start: number;
  allow: number;
  ask: number;
  refuse: number;
}

/** Decisions per bucket: 5 minutes over the last hour, or an hour over the last day. */
export function decisionBuckets(events: AgentEvent[], range: Range, now: number): { size: number; buckets: DecisionBucket[] } {
  const size = range === "1h" ? 5 * 60_000 : 3_600_000;
  const count = range === "1h" ? 12 : 24;
  const end = Math.floor(now / size) * size + size;
  const start = end - count * size;
  const buckets: DecisionBucket[] = Array.from({ length: count }, (_, i) => ({ start: start + i * size, allow: 0, ask: 0, refuse: 0 }));
  for (const e of dedupe(events)) {
    if (e.kind !== "decision") continue;
    const i = Math.floor((Date.parse(e.at) - start) / size);
    if (i >= 0 && i < count) buckets[i]![e.detail.verdict as Verdict] += 1;
  }
  return { size, buckets };
}

/* ---------- Prices ---------- */

export interface PriceSeries {
  tokenId: string;
  symbol: string;
  points: { t: number; price: number }[];
}

/** Price reads per token, oldest first, within the range. */
export function priceSeries(events: AgentEvent[], from: number, symbols: Record<string, string>): PriceSeries[] {
  const by = new Map<string, { t: number; price: number }[]>();
  for (const e of dedupe(events)) {
    if (e.kind !== "price_read" || e.status !== "ok" || e.detail.priceHbar === undefined) continue;
    const t = Date.parse(e.at);
    if (t < from) continue;
    const list = by.get(e.detail.tokenId) ?? [];
    list.push({ t, price: e.detail.priceHbar });
    by.set(e.detail.tokenId, list);
  }
  return [...by].map(([tokenId, pts]) => ({ tokenId, symbol: symbols[tokenId] ?? tokenId, points: pts.sort((a, b) => a.t - b.t) }));
}

export interface TriggerLine {
  price: number;
  thresholdPct: number;
  windowMin: number;
}

/**
 * The price at which the card fires right now: the oldest price inside its window, moved by its threshold
 * (the way the worker measures a change). Null without a price in the window.
 */
export function triggerLine(series: PriceSeries, rule: { thresholdPct: number; windowMin: number } | null): TriggerLine | null {
  if (!rule || series.points.length === 0) return null;
  const last = series.points[series.points.length - 1]!;
  const from = last.t - rule.windowMin * 60_000;
  const ref = series.points.find((p) => p.t >= from) ?? last;
  return { price: ref.price * (1 + rule.thresholdPct / 100), ...rule };
}

/** The newest card_eval with condition numbers for a token: its threshold and window. */
export function ruleFromEvals(events: AgentEvent[], tokenId: string): { thresholdPct: number; windowMin: number } | null {
  let best: EventOf<"card_eval"> | null = null;
  for (const e of events) if (e.kind === "card_eval" && e.detail.tokenId === tokenId && e.detail.trigger && (!best || e.id > best.id)) best = e;
  return best?.detail.trigger ? { thresholdPct: best.detail.trigger.thresholdPct, windowMin: best.detail.trigger.windowMin } : null;
}

/* ---------- Errors ---------- */

/** Failed steps and error events, newest first. */
export function latestProblems(events: AgentEvent[], n = 6): AgentEvent[] {
  return dedupe(events.filter(isProblem))
    .sort((a, b) => b.id - a.id)
    .slice(0, n);
}

/* ---------- Format ---------- */

export const clock = (iso: string | number) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const hm = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "3s ago", "4 min ago". */
export function ago(iso: string | number | null, now: number): string {
  if (iso === null) return "never";
  const s = Math.max(0, Math.round((now - (typeof iso === "number" ? iso : Date.parse(iso))) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

export const msText = (ms: number | null | undefined) => (ms === null || ms === undefined ? "–" : ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
