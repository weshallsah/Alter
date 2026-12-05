import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaTool,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { DEFAULT_ANTHROPIC_MODEL } from "./anthropic.js";

export type { BetaMessage, BetaMessageParam, BetaTool };

export interface ChatTurnRequest {
  system: BetaTextBlockParam[];
  messages: BetaMessageParam[];
  tools: BetaTool[];
  maxTokens: number;
  signal?: AbortSignal;
}

/**
 * The model boundary of the chat route: one model call, text streamed through `onText`,
 * the complete message returned. Tests replace it with recorded responses.
 */
export interface ChatModel {
  turn(req: ChatTurnRequest, onText: (delta: string) => void): Promise<BetaMessage>;
}

export function createAnthropicChat({ apiKey, model }: { apiKey: string; model: string }): ChatModel {
  const client = new Anthropic({ apiKey });
  return {
    async turn(req, onText) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: req.messages,
          tools: req.tools,
          cache_control: { type: "ephemeral" },
          output_config: { effort: "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal: req.signal },
      );
      stream.on("text", onText);
      return stream.finalMessage();
    },
  };
}

/** The chat model from env, or undefined when no key is set (the route then answers 503). */
export function chatModelFromEnv(env: NodeJS.ProcessEnv = process.env): ChatModel | undefined {
  if (!env.LLM_API_KEY) return undefined;
  const provider = env.LLM_PROVIDER || "anthropic";
  if (provider !== "anthropic") throw new Error(`Chat supports LLM_PROVIDER "anthropic" only, not "${provider}".`);
  return createAnthropicChat({ apiKey: env.LLM_API_KEY, model: env.LLM_MODEL || DEFAULT_ANTHROPIC_MODEL });
}

/** One plain sentence for a failed model call. Internals stay in the log. */
export function modelErrorWords(err: unknown): string {
  if (err instanceof Anthropic.APIUserAbortError) return "Stopped.";
  if (err instanceof Anthropic.RateLimitError) return "Alter is getting too many questions right now. Try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return "The model key on this server was refused. Whoever runs this Alter needs to check LLM_API_KEY.";
  }
  if (err instanceof Anthropic.APIConnectionError) return "Alter could not reach the model just now. Try again.";
  if (err instanceof Anthropic.InternalServerError) return "The model is busy right now. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return "The model could not answer that. Try again, or rephrase it.";
  return "Something went wrong while answering. Try again.";
}
