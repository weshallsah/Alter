import { describe, expect, it } from "vitest";
import { shownVerdict } from "./types";

const row = (verdict: "allow" | "ask" | "refuse", txStatus: string | null, failedCheck: string | null = null, event = "evaluated") => ({ event, verdict, txStatus, failedCheck });

describe("shownVerdict", () => {
  it("keeps an allowed trade that went through", () => {
    expect(shownVerdict(row("allow", "SUCCESS"))).toEqual({ verdict: "allow", rule: null });
  });
  it("shows an allowed trade the vault rejected as refused by the vault", () => {
    expect(shownVerdict(row("allow", "CONTRACT_REVERT_EXECUTED"))).toEqual({ verdict: "refuse", rule: "onchain_rejected" });
    expect(shownVerdict(row("allow", null))).toEqual({ verdict: "refuse", rule: "onchain_rejected" });
  });
  it("keeps Charter refusals and asks as they are", () => {
    expect(shownVerdict(row("refuse", null, "daily_cap"))).toEqual({ verdict: "refuse", rule: "daily_cap" });
    expect(shownVerdict(row("ask", null))).toEqual({ verdict: "ask", rule: null });
  });
  it("leaves owner answers alone", () => {
    expect(shownVerdict(row("allow", null, null, "approved")).verdict).toBe("allow");
  });
});
