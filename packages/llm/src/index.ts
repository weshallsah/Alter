// STUB (stage 3): signatures from docs/watch/contract.md §4. Stage 5 implements.
import type { z } from "zod";

export { PRICES } from "./prices.js";
export { anthropicProvider, type AnthropicLike } from "./anthropic.js";

const ni = (name: string): never => {
  throw new Error(`not implemented: ${name}`);
};

export interface LlmUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export type LlmErrorKind = "refusal" | "max_tokens" | "no_json" | "schema" | "api";
export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  /** null only when no response arrived. */
  readonly usage: LlmUsage | null;
  constructor(kind: LlmErrorKind, usage: LlmUsage | null, message?: string) {
    super(message ?? kind);
    this.name = "LlmError";
    this.kind = kind;
    this.usage = usage;
  }
}
export class UnknownModelError extends Error {}
export interface LlmProvider {
  parse(req: { model: string; maxTokens: number; prompt: string; schema: z.ZodType; lowEffort: boolean }): Promise<{ parsed: unknown; stopReason: string; usage: LlmUsage }>;
}
export function completeJson<S extends z.ZodType>(
  _schema: S,
  _prompt: string,
  _opts: { model: string; maxTokens: number; lowEffort?: boolean; provider?: LlmProvider },
): Promise<{ data: z.infer<S>; usage: LlmUsage }> {
  return ni("completeJson");
}
export function costUsd(_u: LlmUsage): number {
  return ni("costUsd");
}
export function worstCaseUsd(_model: string, _prompt: string, _maxTokens: number): number {
  return ni("worstCaseUsd");
}
