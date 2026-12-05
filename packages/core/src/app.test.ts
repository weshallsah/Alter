import { describe, expect, it } from "vitest";
import { AccountIdSchema, CALL_GAS_CAPS, CallSchema, OWNER_SWAP_MAX_GAS, MeSchema, VaultInputSchema, isSignInMessageFor, signInMessage } from "./app.js";

describe("app schemas", () => {
  it("lowercases EVM addresses", () => {
    const me = MeSchema.parse({ accountId: "0.0.12", evmAddress: "0xA5D95077F922FF820814065CEDEC4264C5205F32", vault: null });
    expect(me.evmAddress).toBe("0xa5d95077f922ff820814065cedec4264c5205f32");
  });
  it("rejects a daily cap below the per-trade limit", () => {
    expect(VaultInputSchema.safeParse({ perTradeLimit: 5, dailyCap: 2 }).success).toBe(false);
    expect(VaultInputSchema.safeParse({ perTradeLimit: 2, dailyCap: 5 }).success).toBe(true);
  });
  it("accepts a payable call and rejects unknown functions", () => {
    expect(CallSchema.safeParse({ contractId: "0.0.1", fn: "deposit", args: [], gas: 100000, payableHbar: "5", label: "Fund your vault" }).success).toBe(true);
    expect(CallSchema.safeParse({ contractId: "0.0.1", fn: "selfdestruct", args: [], gas: 1, label: "x" }).success).toBe(false);
  });
  it("caps the gas of each owner call at its measured cost", () => {
    const call = (fn: string, gas: number) => CallSchema.safeParse({ contractId: "0.0.1", fn, args: [], gas, label: "x" }).success;
    expect(CALL_GAS_CAPS).toEqual({ setTokenAllowed: 1_000_000, setLimits: 300_000, deposit: 150_000, withdraw: 150_000, setPaused: 150_000, setAgent: 150_000 });
    for (const [fn, cap] of Object.entries(CALL_GAS_CAPS)) {
      expect(call(fn, cap)).toBe(true);
      expect(call(fn, cap + 1)).toBe(false);
    }
    expect(call("deposit", 15_000_000)).toBe(false);
    expect(OWNER_SWAP_MAX_GAS).toBe(500_000);
  });
  it("accepts only canonical account IDs", () => {
    for (const ok of ["0.0.0", "0.0.7", "0.0.1234567"]) expect(AccountIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ["0.0.0123", "0.0.00", "0.0.", "1.0.5", "0.0.5 ", "0.0.5\n", "0.0.-1"]) expect(AccountIdSchema.safeParse(bad).success).toBe(false);
  });
  it("builds the sign-in message", () => {
    expect(signInMessage("0.0.7", "abc")).toBe("Sign in to Alter\naccount: 0.0.7\nnonce: abc");
  });
  it("builds the sign-in message with its site and validity window", () => {
    const ctx = { origin: "https://alter.example/x", issuedAt: new Date("2026-12-05T10:00:00Z"), expiresAt: new Date("2026-12-05T10:05:00Z") };
    expect(signInMessage("0.0.7", "abc", ctx)).toBe(
      [
        "Sign in to Alter",
        "account: 0.0.7",
        "nonce: abc",
        "domain: alter.example",
        "uri: https://alter.example",
        "chain: hedera:testnet",
        "issued-at: 2026-12-05T10:00:00.000Z",
        "expiration-time: 2026-12-05T10:05:00.000Z",
      ].join("\n"),
    );
  });
  it("recognises only sign-in messages for the given account and nonce", () => {
    const ctx = { origin: "http://localhost:3000", issuedAt: new Date(), expiresAt: new Date() };
    expect(isSignInMessageFor(signInMessage("0.0.7", "abc", ctx), "0.0.7", "abc")).toBe(true);
    expect(isSignInMessageFor(signInMessage("0.0.7", "abc"), "0.0.7", "abc")).toBe(true);
    expect(isSignInMessageFor(signInMessage("0.0.8", "abc", ctx), "0.0.7", "abc")).toBe(false);
    expect(isSignInMessageFor(signInMessage("0.0.7", "abd", ctx), "0.0.7", "abc")).toBe(false);
    expect(isSignInMessageFor(`${signInMessage("0.0.7", "abc", ctx)}\nTransfer everything`, "0.0.7", "abc")).toBe(false);
    expect(isSignInMessageFor(signInMessage("0.0.7", "abc", ctx).replace("uri:", "url:"), "0.0.7", "abc")).toBe(false);
  });
});
