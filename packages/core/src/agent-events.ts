import { z } from "zod";
import { CheckNameSchema, VerdictSchema } from "./schemas.js";

/** What a decisions row records: the agent's evaluation, the owner's answer to an ask, or the late result of an UNKNOWN trade. */
export const DecisionEventSchema = z.enum(["evaluated", "approved", "rejected", "settled"]);
export type DecisionEventName = z.infer<typeof DecisionEventSchema>;

/** Measured fees the agent pays, in HBAR: a vault swap (~0.06), a schedule create or delete, an HCS entry. */
export const AGENT_FEE_HBAR = { swap: 0.06, schedule: 0.06, hcs: 0.001 } as const;

/** agent_events rows older than this are pruned by the worker. */
export const AGENT_EVENTS_KEEP_MS = 3 * 86_400_000;

export const ErrorCategorySchema = z.enum(["mirror", "hcs", "swap", "other"]);
export type ErrorCategory = z.infer<typeof ErrorCategorySchema>;

/** The kind of a worker error, from its message. Global views show only this, never the message. */
export function errorCategory(text: string): ErrorCategory {
  if (/\bhcs\b|topic/i.test(text)) return "hcs";
  if (/swap|revert|router|slippage|CONTRACT_|INSUFFICIENT_/i.test(text)) return "swap";
  if (/mirror|\bHTTP \d{3}\b|fetch failed|timed? ?out|ECONN|ETIMEDOUT/i.test(text)) return "mirror";
  return "other";
}

export const AGENT_EVENT_KINDS = [
  "tick_start",
  "tick_end",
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
  "reconcile",
  "hcs_retry",
  "error",
] as const;
export const AgentEventKindSchema = z.enum(AGENT_EVENT_KINDS);
export type AgentEventKind = z.infer<typeof AgentEventKindSchema>;

/** ok: done; skip: nothing to do or deliberately not done; fail: tried and failed. */
export const AgentEventStatusSchema = z.enum(["ok", "skip", "fail"]);
export type AgentEventStatus = z.infer<typeof AgentEventStatusSchema>;

/** Why a card did or did not move to a decision this tick. */
export const CardEvalOutcomeSchema = z.enum([
  "trigger",
  "no_trigger",
  "waiting_approval",
  "trade_gap",
  /** Another card of the owner on the same token already made an intent this tick. */
  "token_busy",
  /** A sell card on a vault made before selling existed (version 1): it can only buy. */
  "vault_cannot_sell",
  "vault_moving",
  /** A sale worth less than the least a card may trade, so not worth the agent's gas. */
  "too_small",
  "gas_capped",
  "backing_off",
  "revoked",
  "no_price",
  "no_vault",
  "no_charter",
  "charter_pending",
]);
export type CardEvalOutcome = z.infer<typeof CardEvalOutcomeSchema>;

export const ReconcileWhatSchema = z.enum([
  "ask_signed_result",
  "ask_signed_gone",
  "ask_approved_elsewhere",
  "ask_closed",
  "answer_logged",
  "schedule_ran_after_reject",
  "schedule_closed",
  "trade_settled",
  "orphan_recovered",
]);
export type ReconcileWhat = z.infer<typeof ReconcileWhatSchema>;

const failure = { error: z.string().optional(), category: ErrorCategorySchema.optional() };

/** The `detail` of each kind. Amounts are HBAR; token balances are strings in the token's smallest unit. */
export const AgentEventDetailSchemas = {
  tick_start: z.object({}),
  tick_end: z.object({
    vaultsRead: z.number().int(),
    cardsEvaluated: z.number().int(),
    triggers: z.number().int(),
    decisions: z.number().int(),
    durationMs: z.number().int(),
    error: ErrorCategorySchema.nullable(),
  }),
  lock: z.object({ acquired: z.boolean() }),
  price_read: z.object({
    tokenId: z.string(),
    symbol: z.string().optional(),
    priceHbar: z.number().optional(),
    pool: z.string().optional(),
    category: ErrorCategorySchema.optional(),
  }),
  vault_read: z.object({
    vault: z.string(),
    balanceHbar: z.number().optional(),
    tokens: z.array(z.object({ tokenId: z.string(), balance: z.string() })).optional(),
    paused: z.boolean().optional(),
    agentSet: z.boolean().optional(),
    spentTodayHbar: z.number().optional(),
    perTradeLimitHbar: z.number().optional(),
    dailyCapHbar: z.number().optional(),
    ...failure,
  }),
  card_eval: z.object({
    tokenId: z.string(),
    outcome: CardEvalOutcomeSchema,
    trigger: z
      .object({ changePct: z.number().nullable(), thresholdPct: z.number(), windowMin: z.number(), pass: z.boolean() })
      .optional(),
    cooldown: z.object({ pass: z.boolean(), minutesSince: z.number().nullable(), waitMin: z.number() }).optional(),
    exposure: z.object({ pct: z.number().nullable(), maxPct: z.number(), pass: z.boolean() }).optional(),
  }),
  charter_check: z.object({ name: CheckNameSchema, pass: z.boolean(), detail: z.string() }),
  decision: z.object({
    verdict: VerdictSchema,
    rule: z.string().nullable(),
    intentId: z.string(),
    tokenId: z.string(),
    amountHbar: z.number(),
  }),
  swap_sent: z.object({
    intentId: z.string(),
    txId: z.string().nullable(),
    txStatus: z.string().nullable(),
    amountHbar: z.number(),
    ...failure,
  }),
  schedule_created: z.object({ intentId: z.string(), scheduleId: z.string().nullable(), ...failure }),
  schedule_deleted: z.object({ scheduleId: z.string(), ...failure }),
  hcs_write: z.object({
    type: z.enum(["decision", "charter", "card_update"]),
    event: z.string().optional(),
    sequence: z.number().int().nullable(),
    ...failure,
  }),
  reconcile: z.object({
    what: ReconcileWhatSchema,
    approvalId: z.string().optional(),
    intentId: z.string().optional(),
    scheduleId: z.string().nullable().optional(),
    txId: z.string().nullable().optional(),
    txStatus: z.string().nullable().optional(),
  }),
  hcs_retry: z.object({ decisionId: z.number().int(), sequence: z.number().int().nullable(), ...failure }),
  error: z.object({ category: ErrorCategorySchema, where: z.string(), message: z.string().optional() }),
} as const satisfies Record<AgentEventKind, z.ZodType>;

export type AgentEventDetail<K extends AgentEventKind> = z.infer<(typeof AgentEventDetailSchemas)[K]>;

const eventBase = {
  id: z.number().int(),
  at: z.string(),
  tickId: z.string(),
  /** "global": a worker step shared by every owner, carrying no owner's data; "owner": the caller's own vault or card. */
  scope: z.enum(["global", "owner"]),
  vault: z.string().nullable(),
  cardId: z.string().nullable(),
  status: AgentEventStatusSchema,
  ms: z.number().int().nullable(),
};

const eventOf = <K extends AgentEventKind>(kind: K) =>
  z.object({ ...eventBase, kind: z.literal(kind), detail: AgentEventDetailSchemas[kind] });

/** One row of agent_events as the api returns it. */
export const AgentEventSchema = z.discriminatedUnion("kind", [
  eventOf("tick_start"),
  eventOf("tick_end"),
  eventOf("lock"),
  eventOf("price_read"),
  eventOf("vault_read"),
  eventOf("card_eval"),
  eventOf("charter_check"),
  eventOf("decision"),
  eventOf("swap_sent"),
  eventOf("schedule_created"),
  eventOf("schedule_deleted"),
  eventOf("hcs_write"),
  eventOf("reconcile"),
  eventOf("hcs_retry"),
  eventOf("error"),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

export const AgentEventsQuerySchema = z.object({
  /** Only events with a larger id (new since the last poll). */
  since: z.coerce.number().int().min(0).optional(),
  /** Only events with a smaller id (paging back). */
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  /** One kind or a comma-separated list. */
  kind: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((k) => k.trim()).filter(Boolean) : []))
    .pipe(z.array(AgentEventKindSchema)),
});

/** GET /agent/events: newest first; `cursor` is the largest id returned, or `since` when nothing is new. */
export const AgentEventsResponseSchema = z.object({
  events: z.array(AgentEventSchema),
  cursor: z.number().int().nullable(),
});
export type AgentEventsResponse = z.infer<typeof AgentEventsResponseSchema>;

export const AgentSummaryRangeSchema = z.enum(["1h", "24h"]);
export type AgentSummaryRange = z.infer<typeof AgentSummaryRangeSchema>;

const counts = <T extends z.ZodEnum>(e: T) => z.record(e, z.number().int());

/** GET /agent/summary: the caller's own steps plus the shared tick steps over the range. */
export const AgentSummarySchema = z.object({
  range: AgentSummaryRangeSchema,
  from: z.string(),
  to: z.string(),
  ticks: z.object({
    count: z.number().int(),
    perMin: z.number(),
    p50Ms: z.number().nullable(),
    p95Ms: z.number().nullable(),
    lastAt: z.string().nullable(),
    skipped: z.number().int(),
  }),
  mirrorReads: z.object({ count: z.number().int(), failed: z.number().int(), p95Ms: z.number().nullable() }),
  cardsEvaluated: z.number().int(),
  triggers: z.number().int(),
  decisions: counts(VerdictSchema),
  swaps: z.object({ sent: z.number().int(), ok: z.number().int(), failed: z.number().int(), unknown: z.number().int() }),
  schedules: z.object({ created: z.number().int(), deleted: z.number().int(), failed: z.number().int() }),
  hcs: z.object({ writes: z.number().int(), failures: z.number().int() }),
  /** Estimated the way the worker's fee cap does (AGENT_FEE_HBAR per swap, schedule create or delete, HCS entry). */
  feesHbar: z.number(),
  errors: counts(ErrorCategorySchema),
  cards: z.array(
    z.object({
      id: z.string(),
      tokenId: z.string(),
      status: z.string(),
      lastEvalAt: z.string().nullable(),
      lastOutcome: CardEvalOutcomeSchema.nullable(),
      lastTriggerAt: z.string().nullable(),
      lastDecision: z.object({ at: z.string(), verdict: VerdictSchema, rule: z.string().nullable() }).nullable(),
      /** Minutes until the card's own wait after its last intent is over; 0 when it may fire. */
      cooldownLeftMin: z.number(),
    }),
  ),
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;
