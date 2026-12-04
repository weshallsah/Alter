import { describe, expect, it } from "vitest";
import { encodeHcsMessage, sha256 } from "./hcs.js";
import { expectedSlippageBps, exposurePct, minOutFor, spotOut, toTinybar } from "./intent.js";

describe("intent maths", () => {
  it("converts HBAR to tinybars without float drift", () => {
    expect(toTinybar(1)).toBe(100_000_000n);
    expect(toTinybar(0.1 + 0.2)).toBe(30_000_000n);
  });
  it("spot output uses the token's decimals", () => {
    expect(spotOut(1, 0.02, 6)).toBe(50_000_000n);
  });
  it("expected slippage is the shortfall of the quote against spot", () => {
    expect(expectedSlippageBps(10_000n, 9_970n)).toBe(30);
    expect(expectedSlippageBps(10_000n, 10_050n)).toBe(0);
  });
  it("minimum output applies the Charter's slippage to the spot output", () => {
    expect(minOutFor(10_000n, 100)).toBe(9_900n);
    expect(minOutFor(0n, 100)).toBe(1n);
  });
  it("exposure is the token's share of HBAR plus token value", () => {
    expect(exposurePct(toTinybar(30), 0n, 0.02, 6)).toBe(0);
    expect(exposurePct(toTinybar(30), 500_000_000n, 0.02, 6)).toBeCloseTo(25);
    expect(exposurePct(0n, 0n, 0.02, 6)).toBe(0);
  });
});

describe("HCS entries", () => {
  const decision = {
    v: 1 as const,
    type: "decision" as const,
    agent: "0.0.11733148",
    intentHash: sha256("intent"),
    cardId: "22222222-2222-4222-8222-222222222222",
    verdict: "refuse" as const,
    failedCheck: "token_allowlisted" as const,
    charterHash: sha256("charter"),
    txId: "0.0.11733148@1796414675.430767526",
    ts: "2026-12-05T10:00:00.000Z",
  };
  it("a full decision entry is well under 1 KB", () => {
    expect(Buffer.byteLength(encodeHcsMessage(decision))).toBeLessThan(512);
  });
  it("rejects an entry that does not match the schema", () => {
    expect(() => encodeHcsMessage({ ...decision, verdict: "maybe" } as never)).toThrow();
  });
  it("rejects an entry of 1 KB or more", () => {
    expect(() => encodeHcsMessage({ ...decision, intentHash: "x".repeat(1100) })).toThrow(/limit/);
  });
});
