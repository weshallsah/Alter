import { describe, expect, it } from "vitest";
import { backingOff, MAX_BACKOFF_MIN, refusalBackoff, type PastDecision } from "./backoff.js";
import { parseMaxBackoffMin } from "./config.js";

const t0 = new Date("2026-12-05T10:00:00Z");
const refuse = (failedCheck: string, minAgo = 0): PastDecision => ({
  verdict: "refuse",
  failedCheck,
  txId: null,
  txStatus: null,
  createdAt: new Date(t0.getTime() - minAgo * 60_000),
});
const allowOk: PastDecision = { verdict: "allow", failedCheck: null, txId: "0.0.1@1.1", txStatus: "SUCCESS", createdAt: t0 };

describe("refusalBackoff", () => {
  it("has no backoff for a card that was not refused last", () => {
    expect(refusalBackoff([], 1)).toBeNull();
    expect(refusalBackoff([allowOk, refuse("daily_cap")], 1)).toBeNull();
    expect(refusalBackoff([{ ...allowOk, verdict: "ask", txId: null, txStatus: null }], 1)).toBeNull();
  });

  it("doubles the wait with each refusal in a row for the same reason", () => {
    const waits = [1, 2, 3, 4].map((n) => refusalBackoff(Array.from({ length: n }, () => refuse("token_banned")), 1)!.waitMin);
    expect(waits).toEqual([2, 4, 8, 16]);
  });

  it("caps the wait at 30 minutes", () => {
    const b = refusalBackoff(Array.from({ length: 10 }, () => refuse("token_banned")), 1)!;
    expect(b.waitMin).toBe(MAX_BACKOFF_MIN);
    expect(b.until.getTime() - t0.getTime()).toBe(30 * 60_000);
  });

  it("starts from the card's own cooldown", () => {
    expect(refusalBackoff([refuse("slippage")], 5)!.waitMin).toBe(10);
    expect(refusalBackoff([refuse("slippage"), refuse("slippage")], 10)!.waitMin).toBe(30);
  });

  it("restarts the streak when the reason changes", () => {
    const b = refusalBackoff([refuse("daily_cap"), refuse("token_banned"), refuse("token_banned")], 1)!;
    expect(b).toMatchObject({ reason: "daily_cap", streak: 1, waitMin: 2 });
  });

  it("treats a trade the contract rejected on-chain as a refusal", () => {
    const reverted: PastDecision = { ...allowOk, txStatus: "CONTRACT_REVERT_EXECUTED" };
    expect(refusalBackoff([reverted, reverted], 1)).toMatchObject({ reason: "onchain_rejected", streak: 2, waitMin: 4 });
  });

  it("keeps the card quiet until the wait is over", () => {
    const b = refusalBackoff([refuse("token_banned"), refuse("token_banned")], 1); // 4 minutes
    expect(backingOff(b, new Date(t0.getTime() + 3 * 60_000))).toBe(true);
    expect(backingOff(b, new Date(t0.getTime() + 4 * 60_000))).toBe(false);
    expect(backingOff(null, t0)).toBe(false);
  });
});

describe("configurable ceiling", () => {
  it("caps the wait at the configured maximum", () => {
    const many = Array.from({ length: 10 }, () => refuse("token_banned"));
    expect(refusalBackoff(many, 1, 8)!.waitMin).toBe(8);
    expect(refusalBackoff(many, 1)!.waitMin).toBe(MAX_BACKOFF_MIN);
  });

  it("reads WORKER_MAX_BACKOFF_MIN, falling back on a bad value", () => {
    expect(parseMaxBackoffMin("12")).toBe(12);
    expect(parseMaxBackoffMin(undefined)).toBe(MAX_BACKOFF_MIN);
    expect(parseMaxBackoffMin("0")).toBe(MAX_BACKOFF_MIN);
    expect(parseMaxBackoffMin("abc")).toBe(MAX_BACKOFF_MIN);
  });
});
