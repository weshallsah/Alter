import { describe, expect, it } from "vitest";
import { z } from "zod";
import { completeJson, costUsd, LlmError, PRICES, UnknownModelError, worstCaseUsd, type LlmProvider, type LlmUsage } from "./index.js";

// Acceptance tests, docs/watch/contract.md §12 (llm), green at stage 5.

const HAIKU = "claude-haiku-5-5";
const usage = (o: Partial<LlmUsage> = {}): LlmUsage => ({ model: HAIKU, inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0, ...o });
const Schema = z.object({ scores: z.array(z.object({ storyId: z.string(), label: z.enum(["bad", "neutral", "good"]) })) });
const opts = (provider: LlmProvider, o: { lowEffort?: boolean } = {}) => ({ model: HAIKU, maxTokens: 1000, provider, ...o });

/** A provider that answers with `reply` and records every request. */
function fake(reply: { parsed: unknown; stopReason: string; usage: LlmUsage } | Error) {
  const calls: Parameters<LlmProvider["parse"]>[0][] = [];
  const provider: LlmProvider = {
    async parse(req) {
      calls.push(req);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { provider, calls };
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

describe("completeJson", () => {
  it("returns the data and the usage on success", async () => {
    const data = { scores: [{ storyId: "TSLA:a", label: "bad" }] };
    const { provider, calls } = fake({ parsed: data, stopReason: "end_turn", usage: usage() });
    const out = await completeJson(Schema, "prompt", opts(provider));
    expect(out).toEqual({ data, usage: usage() });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.model).toBe(HAIKU);
    expect(calls[0]!.maxTokens).toBe(1000);
    expect(calls[0]!.prompt).toBe("prompt");
  });

  for (const [what, reply, kind] of [
    ["stop_reason refusal", { parsed: null, stopReason: "refusal", usage: usage() }, "refusal"],
    ["stop_reason max_tokens", { parsed: null, stopReason: "max_tokens", usage: usage({ outputTokens: 1000 }) }, "max_tokens"],
    ["a null parse", { parsed: null, stopReason: "end_turn", usage: usage() }, "no_json"],
    ["a schema failure", { parsed: { scores: [{ storyId: 1 }] }, stopReason: "end_turn", usage: usage() }, "schema"],
  ] as const) {
    it(`${what} → LlmError("${kind}") with the usage`, async () => {
      const { provider } = fake(reply);
      const err = await rejection(completeJson(Schema, "prompt", opts(provider)));
      expect(err).toBeInstanceOf(LlmError);
      expect((err as LlmError).kind).toBe(kind);
      expect((err as LlmError).usage).toEqual(reply.usage);
    });
  }

  it('an API or connection error (no response) → LlmError("api", null)', async () => {
    const { provider } = fake(new Error("connect ECONNREFUSED"));
    const err = await rejection(completeJson(Schema, "prompt", opts(provider)));
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe("api");
    expect((err as LlmError).usage).toBeNull();
  });

  it("lowEffort: true reaches the provider; it defaults to false", async () => {
    const data = { scores: [] };
    const a = fake({ parsed: data, stopReason: "end_turn", usage: usage() });
    await completeJson(Schema, "p", opts(a.provider, { lowEffort: true }));
    expect(a.calls[0]!.lowEffort).toBe(true);
    const b = fake({ parsed: data, stopReason: "end_turn", usage: usage() });
    await completeJson(Schema, "p", opts(b.provider));
    expect(b.calls[0]!.lowEffort).toBe(false);
  });
});

describe("prices", () => {
  it("unknown model refuses: costUsd with claude-unknown → UnknownModelError", () => {
    expect(() => costUsd(usage({ model: "claude-unknown" })), "not implemented: costUsd refuses an unknown model (contract §4, stage 5)").toThrow(UnknownModelError);
  });
  it("worstCaseUsd with an unknown model → UnknownModelError", () => {
    expect(() => worstCaseUsd("claude-unknown", "x", 1000), "not implemented: worstCaseUsd refuses an unknown model (contract §4, stage 5)").toThrow(UnknownModelError);
  });
  it('worstCaseUsd("claude-haiku-5-5", "x".repeat(3000), 1000) = 0.0006', () => {
    expect(worstCaseUsd(HAIKU, "x".repeat(3000), 1000)).toBeCloseTo(0.0006, 10);
  });
  it("worstCaseUsd counts ceil(prompt.length / 3) input tokens", () => {
    // 3001 chars → 1001 tokens in: 1001 × 0.10 + 1000 × 0.50 per million.
    expect(worstCaseUsd(HAIKU, "x".repeat(3001), 1000)).toBeCloseTo((1001 * 0.1 + 1000 * 0.5) / 1e6, 12);
  });
  it("costUsd prices every token kind (Haiku 0.10 / 0.50 / 0.01 / 0.125 per million)", () => {
    const u = usage({ inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 });
    expect(costUsd(u)).toBeCloseTo(0.1 + 0.5 + 0.01 + 0.125, 10);
  });
  it("lists Haiku 5.5 and Opus 5.5 with the contract's prices", () => {
    expect(PRICES[HAIKU], "not implemented: PRICES (contract §4, stage 5)").toEqual({ inPerMTok: 0.1, outPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 });
    expect(PRICES["claude-opus-5-5"]).toEqual({ inPerMTok: 4, outPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 });
  });
});
