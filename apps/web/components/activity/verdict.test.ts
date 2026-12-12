import { describe, expect, it } from "vitest";
import { plainLine, shownExplanation, shownVerdict } from "./types";

const row = (verdict: "allow" | "ask" | "refuse", txStatus: string | null, failedCheck: string | null = null, event = "evaluated") => ({ event, verdict, txStatus, failedCheck });

describe("shownVerdict", () => {
  it("keeps an allowed trade that went through", () => {
    expect(shownVerdict(row("allow", "SUCCESS"))).toEqual({ verdict: "allow", rule: null });
    // The Base worker stores the receipt status in lowercase.
    expect(shownVerdict(row("allow", "success"))).toEqual({ verdict: "allow", rule: null });
    expect(shownVerdict(row("allow", "reverted"))).toEqual({ verdict: "refuse", rule: "onchain_rejected" });
  });
  it("shows an allowed trade the vault rejected as refused by the vault", () => {
    expect(shownVerdict(row("allow", "CONTRACT_REVERT_EXECUTED"))).toEqual({ verdict: "refuse", rule: "onchain_rejected" });
    expect(shownVerdict(row("allow", null))).toEqual({ verdict: "refuse", rule: "onchain_rejected" });
  });
  it("shows an allowed trade Base Sepolia hasn't confirmed as pending, not refused", () => {
    expect(shownVerdict(row("allow", "UNKNOWN"))).toEqual({ verdict: "pending", rule: null });
  });
  it("keeps Charter refusals and asks as they are", () => {
    expect(shownVerdict(row("refuse", null, "daily_cap"))).toEqual({ verdict: "refuse", rule: "daily_cap" });
    expect(shownVerdict(row("ask", null))).toEqual({ verdict: "ask", rule: null });
  });
  it("leaves owner answers alone", () => {
    expect(shownVerdict(row("allow", null, null, "approved")).verdict).toBe("allow");
  });
});

describe("shownExplanation", () => {
  const base = { event: "evaluated", verdict: "allow" as const, failedCheck: null };
  it("leads with the vault's reason when the vault refused the trade", () => {
    const explanation = "Allowed. ACME is on the allowed list. Your vault refused it: Alter's agent no longer holds its key.";
    expect(shownExplanation({ ...base, txStatus: "CONTRACT_REVERT_EXECUTED", explanation })).toBe(
      "Your vault refused it: Alter's agent no longer holds its key. Your Charter would have allowed it.",
    );
    expect(shownExplanation({ ...base, txStatus: null, explanation: "Allowed. Old wording." })).toBe("Your vault refused the trade on-chain. Your Charter would have allowed it.");
  });
  it("keeps every other explanation as written", () => {
    expect(shownExplanation({ ...base, txStatus: "SUCCESS", explanation: "Allowed. Fine." })).toBe("Allowed. Fine.");
  });
});

describe("plainLine", () => {
  const intent = { amountIn: 1, tokenOut: "0x0000000000000000000000000000000000120f46", tokenOutSymbol: "ACME" };
  const d = (over: Partial<Parameters<typeof plainLine>[0]>) => ({
    event: "evaluated",
    verdict: "allow" as const,
    failedCheck: null,
    txStatus: "SUCCESS",
    explanation: "",
    checks: [],
    intent,
    ...over,
  });
  it("says an unconfirmed trade is pending", () => {
    expect(plainLine(d({ txStatus: "UNKNOWN", explanation: "Allowed." }))).toBe("Pending: Alter is confirming this trade on Base Sepolia.");
    expect(shownExplanation({ ...d({ txStatus: "UNKNOWN" }), explanation: "Allowed. Fine." })).toBe("Allowed. Fine.");
  });
  it("says what you signed and what Alter bought", () => {
    expect(plainLine(d({ event: "approved" }))).toBe("You signed. Alter bought 1 ETH of ACME.");
    expect(plainLine(d({}))).toBe("Alter bought 1 ETH of ACME.");
  });
  it("names the vault's reason for an on-chain refusal", () => {
    const explanation = "Allowed. ACME is on the allowed list. Your vault refused it: Alter's agent no longer holds its key.";
    expect(plainLine(d({ txStatus: "CONTRACT_REVERT_EXECUTED", explanation }))).toBe("Refused by your vault: Alter's key was revoked.");
  });
  it("gives the per-trade limit when it asks", () => {
    const checks = [{ name: "per_trade_limit", pass: false, detail: "This trade is 1 ETH; the Charter's per-trade limit is 0.5 ETH." }];
    expect(plainLine(d({ verdict: "ask", failedCheck: "per_trade_limit", txStatus: null, checks }))).toBe("Asked you: 1 ETH is over your 0.5 ETH per-trade limit.");
  });
  it("gives the daily cap when it refuses", () => {
    const checks = [{ name: "daily_cap", pass: false, detail: "4.75 ETH spent today plus this 1 ETH would exceed the Charter's daily cap of 5 ETH." }];
    expect(plainLine(d({ verdict: "refuse", failedCheck: "daily_cap", txStatus: null, checks }))).toBe("Refused: 1 ETH more would pass your 5 ETH daily cap.");
  });
});
