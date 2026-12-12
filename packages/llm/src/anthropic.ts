// STUB (stage 3): docs/watch/contract.md §4. Stage 5 writes the Anthropic provider (client.messages.create).
import type { LlmProvider } from "./index.js";

/** The slice of the Anthropic SDK client the provider uses; tests pass a fake. `new Anthropic({ apiKey })` fits it. */
export interface AnthropicLike {
  messages: {
    create(params: Record<string, unknown>): Promise<{
      content: readonly { type: string; text?: string }[];
      stop_reason: string | null;
      usage: {
        input_tokens: number;
        output_tokens: number;
        cache_read_input_tokens?: number | null;
        cache_creation_input_tokens?: number | null;
      };
    }>;
  };
}

/** The production LlmProvider (contract §4): one messages.create call per parse. */
export function anthropicProvider(_client: AnthropicLike): LlmProvider {
  throw new Error("not implemented: anthropicProvider");
}
