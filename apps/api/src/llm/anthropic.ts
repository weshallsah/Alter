import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LlmProviderFactory } from "./types.js";

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

export const createAnthropicProvider: LlmProviderFactory = ({ model, apiKey }) => {
  const client = new Anthropic({ apiKey });

  return {
    async completeJson(schema, prompt) {
      const response = await client.messages.parse({
        model,
        max_tokens: 16000,
        messages: [{ role: "user", content: prompt }],
        output_config: { format: zodOutputFormat(schema) },
      });

      if (response.stop_reason === "refusal") {
        throw new Error("LLM declined the request");
      }
      if (response.stop_reason === "max_tokens") {
        throw new Error("LLM response was cut off at max_tokens");
      }
      if (response.parsed_output == null) {
        throw new Error("LLM returned no parsable JSON");
      }
      return response.parsed_output;
    },
  };
};
