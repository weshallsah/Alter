import type { z } from "zod";
import { DEFAULT_ANTHROPIC_MODEL, createAnthropicProvider } from "./anthropic.js";
import type { LlmProvider, LlmProviderFactory } from "./types.js";

/** Registered vendors. Add a line here to support another one. */
const providers: Record<string, { create: LlmProviderFactory; defaultModel: string }> = {
  anthropic: { create: createAnthropicProvider, defaultModel: DEFAULT_ANTHROPIC_MODEL },
};

let cached: LlmProvider | undefined;

function getProvider(): LlmProvider {
  if (cached) return cached;

  const name = process.env.LLM_PROVIDER || "anthropic";
  const entry = providers[name];
  if (!entry) {
    throw new Error(`Unknown LLM_PROVIDER "${name}". Supported: ${Object.keys(providers).join(", ")}`);
  }
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new Error("LLM_API_KEY is not set");

  cached = entry.create({ model: process.env.LLM_MODEL || entry.defaultModel, apiKey });
  return cached;
}

/**
 * Ask the configured LLM for JSON matching `schema`.
 * The result is always validated against `schema` here, whatever the provider did.
 */
export async function completeJson<S extends z.ZodType>(schema: S, prompt: string): Promise<z.infer<S>> {
  const raw = await getProvider().completeJson(schema, prompt);
  return schema.parse(raw);
}
