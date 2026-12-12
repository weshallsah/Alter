import { describe, expect, it } from "vitest";
import { z } from "zod";
import { anthropicProvider, LlmError, type AnthropicLike } from "./index.js";

// Acceptance tests, docs/watch/contract.md §12 (llm, the Anthropic provider), green at stage 5.
// A fake client stands in for `new Anthropic({ apiKey })`: no network, no key.

const HAIKU = "claude-haiku-5-5";
const Schema = z.object({ scores: z.array(z.object({ storyId: z.string(), label: z.enum(["bad", "neutral", "good"]) })) });
type Reply = Awaited<ReturnType<AnthropicLike["messages"]["create"]>>;

function fakeClient(reply: Reply | Error) {
  const requests: Record<string, unknown>[] = [];
  const client: AnthropicLike = {
    messages: {
      async create(params) {
        requests.push(params);
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  };
  return { client, requests };
}
const ok = (text: string, o: Partial<Reply> = {}): Reply => ({
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 64, cache_creation_input_tokens: 32 },
  ...o,
});
const req = (lowEffort: boolean) => ({ model: HAIKU, maxTokens: 1000, prompt: "the prompt", schema: Schema, lowEffort });

describe("anthropicProvider", () => {
  it("lowEffort: one messages.create with effort low and thinking disabled, the prompt as the one user message", async () => {
    const { client, requests } = fakeClient(ok('{"scores":[]}'));
    await anthropicProvider(client).parse(req(true));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      model: HAIKU,
      max_tokens: 1000,
      messages: [{ role: "user", content: "the prompt" }],
      output_config: { format: expect.objectContaining({ type: "json_schema" }), effort: "low" },
      thinking: { type: "disabled" },
    });
  });

  it("without lowEffort: no effort and no thinking key are sent", async () => {
    const { client, requests } = fakeClient(ok('{"scores":[]}'));
    await anthropicProvider(client).parse(req(false));
    const sent = requests[0]!;
    expect("thinking" in sent).toBe(false);
    expect(sent.output_config).toEqual({ format: expect.objectContaining({ type: "json_schema" }) });
  });

  it("maps the text block to parsed and response.usage to LlmUsage (cache read and creation included; model = the requested model)", async () => {
    const { client } = fakeClient(ok('{"scores":[{"storyId":"TSLA:a","label":"bad"}]}'));
    const out = await anthropicProvider(client).parse(req(true));
    expect(out).toEqual({
      parsed: { scores: [{ storyId: "TSLA:a", label: "bad" }] },
      stopReason: "end_turn",
      usage: { model: HAIKU, inputTokens: 1200, outputTokens: 300, cacheReadTokens: 64, cacheWriteTokens: 32 },
    });
  });

  it("null cache fields count as 0; a refusal's stop_reason comes back as is, with its usage", async () => {
    const { client } = fakeClient(
      ok("", { content: [], stop_reason: "refusal", usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null } }),
    );
    const out = await anthropicProvider(client).parse(req(true));
    expect(out).toEqual({ parsed: null, stopReason: "refusal", usage: { model: HAIKU, inputTokens: 10, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } });
  });

  it("text that is not JSON → parsed null (completeJson then throws no_json with the usage), never a throw", async () => {
    const { client } = fakeClient(ok("not json {"));
    const out = await anthropicProvider(client).parse(req(true));
    expect(out.parsed).toBeNull();
    expect(out.usage.inputTokens).toBe(1200);
  });

  it("does not validate the schema itself: a wrong shape comes back parsed, so completeJson reports schema with the usage", async () => {
    const { client } = fakeClient(ok('{"scores":[{"storyId":1}]}'));
    const out = await anthropicProvider(client).parse(req(true));
    expect(out.parsed).toEqual({ scores: [{ storyId: 1 }] });
  });

  for (const [what, err] of [
    ["an SDK APIError (429)", Object.assign(new Error("429 rate_limit_error"), { name: "RateLimitError", status: 429 })],
    ["a connection error", Object.assign(new Error("Connection error."), { name: "APIConnectionError" })],
  ] as const) {
    it(`${what} → LlmError("api", null)`, async () => {
      const { client } = fakeClient(err);
      const provider = anthropicProvider(client);
      let caught: unknown = null;
      try {
        await provider.parse(req(true));
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(LlmError);
      expect((caught as LlmError).kind).toBe("api");
      expect((caught as LlmError).usage).toBeNull();
    });
  }
});
