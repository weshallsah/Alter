import { describe, expect, it } from "vitest";
import { AccountIdSchema, CallSchema, MeSchema, VaultInputSchema, signInMessage } from "./app.js";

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
  it("accepts only canonical account IDs", () => {
    for (const ok of ["0.0.0", "0.0.7", "0.0.1234567"]) expect(AccountIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ["0.0.0123", "0.0.00", "0.0.", "1.0.5", "0.0.5 ", "0.0.5\n", "0.0.-1"]) expect(AccountIdSchema.safeParse(bad).success).toBe(false);
  });
  it("builds the sign-in message", () => {
    expect(signInMessage("0.0.7", "abc")).toBe("Sign in to Alter\naccount: 0.0.7\nnonce: abc");
  });
});
