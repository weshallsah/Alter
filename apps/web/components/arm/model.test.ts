import { describe, expect, it } from "vitest";
import { encodeCall } from "../../lib/wallet/encode";
import type { FoundHabit } from "../../lib/types";
import recorded from "../habits/fixtures/vault-habit.json";
import { armCopy, armRequest, customArmRequest, depositCall, parseAmount, parseLimits, suggestionArmRequest } from "./model";

const found = recorded.habit as unknown as FoundHabit;
const base = { found, original: found.draft, learnedFrom: "0x0000000000000000000000000000000000b2e078", network: "testnet" as const };

describe("which endpoint arms a card", () => {
  it("arms the signed-in account's own habit through /habits/arm, sending only changed numbers", () => {
    const same = armRequest({ ...base, draft: found.draft, own: true });
    expect(same).toMatchObject({ path: "/habits/arm", body: { token: "0x0000000000000000000000000000000000120f46", evidenceHash: found.evidenceHash } });
    expect((same.body as { edit?: unknown }).edit).toBeUndefined();

    const draft = { ...found.draft, conditions: { ...found.draft.conditions, minMinutesSinceLastTrade: 4 } };
    expect((armRequest({ ...base, draft, own: true }).body as { edit?: unknown }).edit).toEqual({ minMinutesSinceLastTrade: 4 });
  });

  it("arms a pattern from another account through POST /cards as a confirmed card with its numbers", () => {
    const req = armRequest({ ...base, draft: found.draft, own: false });
    expect(req.path).toBe("/cards");
    expect(req.body).toEqual({
      sourceText: `Learned from the history of 0x0000000000000000000000000000000000b2e078 on Base Sepolia: ${found.sentence}`,
      conditions: found.draft.conditions,
      action: found.draft.action,
      confirmed: true,
    });
    expect(armCopy(req, "SAUCE")).toMatchObject({ title: "Arm this pattern for your vault", source: "Learned from 0x0000000000000000000000000000000000b2e078. It trades from your vault, not theirs." });
  });
});

describe("a card you made yourself", () => {
  it("arms through POST /cards as a confirmed card, titled as yours with no learned-from line", () => {
    const draft = { ...found.draft, conditions: { ...found.draft.conditions, minMinutesSinceLastTrade: 5, maxExposurePct: 50 } };
    const req = customArmRequest(draft, "When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 ETH.");
    expect(req.path).toBe("/cards");
    expect(req.body).toEqual({
      sourceText: "Made by you: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 ETH.",
      conditions: draft.conditions,
      action: draft.action,
      confirmed: true,
    });
    expect(armCopy(req, "SAUCE")).toMatchObject({ title: "Arm your card", source: null });
  });
});

describe("deposit and limits", () => {
  it("builds a payable deposit() the wallet encoder accepts", () => {
    const call = depositCall("0x0000000000000000000000000000000000b33619", "2.5");
    expect(call).toMatchObject({ fn: "deposit", args: [], payableEth: "2.5" });
    expect(encodeCall(call).valueWei).toBe(2_500_000_000_000_000_000n);
  });

  it("checks typed ETH amounts", () => {
    expect(parseAmount("2")).toEqual({ ok: true, value: "2" });
    expect(parseAmount("0.0000000000000000001").ok).toBe(false);
    expect(parseAmount("0").ok).toBe(false);
    expect(parseAmount("abc").ok).toBe(false);
  });

  it("checks the limits the vault is deployed with, as the api does", () => {
    expect(parseLimits("1", "3")).toEqual({ ok: true, value: { perTradeLimit: 1, dailyCap: 3 } });
    expect(parseLimits("2", "1")).toEqual({ ok: false, error: "The daily cap must be at least the per-trade limit." });
    expect(parseLimits("", "1").ok).toBe(false);
    expect(parseLimits("200000", "300000").ok).toBe(false);
  });
});

describe("a suggestion from Alter", () => {
  it("arms through its own accept endpoint with an empty body, and says where the rule came from", () => {
    const req = suggestionArmRequest({ id: "s-1", conditions: found.draft.conditions, action: found.draft.action, sentence: "When SAUCE falls 5%." });
    expect(req).toMatchObject({ path: "/suggestions/s-1/accept", body: {}, suggested: true, own: false });
    expect(req.draft).toEqual({ sourceText: "Suggested by Alter: When SAUCE falls 5%.", conditions: found.draft.conditions, action: found.draft.action });
    const copy = armCopy(req, "SAUCE");
    expect(copy.title).toBe("Accept this suggestion");
    expect(copy.source).toMatch(/past prices.*not a forecast/);
  });
});
