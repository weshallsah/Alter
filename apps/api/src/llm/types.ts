import type { z } from "zod";

export interface LlmConfig {
  model: string;
  apiKey: string;
}

/** One LLM vendor. To add a vendor, implement this and register it in ./index.ts. */
export interface LlmProvider {
  /** Ask the model for JSON matching `schema`. Returns unvalidated data; the caller validates. */
  completeJson(schema: z.ZodType, prompt: string): Promise<unknown>;
}

export type LlmProviderFactory = (config: LlmConfig) => LlmProvider;
