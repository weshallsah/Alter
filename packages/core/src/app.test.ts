import { describe, expect, it } from "vitest";
import { AccountIdSchema, CALL_GAS_CAPS, CallSchema, OWNER_SWAP_MAX_GAS, MeSchema, VaultInputSchema, isSignInMessageFor, signInMessage } from "./app.js";

const VAULT = "0x1234567890abcdef1234567890abcdef12345678";

describe("app schemas", () => {
  it("lowercases EVM addresses", () => {
    const me = MeSchema.parse({ accountId: "0x1234567890ABCDEF1234567890ABCDEF12345678", evmAddress: "0xA5D95077F922FF820814065CEDEC4264C5205F32", vault: null });
    expect(me.evmAddress).toBe("0xa5d95077f922ff820814065cedec4264c5205f32");
    expect(me.accountId).toBe("0x1234567890abcdef1234567890abcdef12345678");
  });
  it("rejects a daily cap below the per-trade limit", () => {
    expect(VaultInputSchema.safeParse({ perTradeLimit: 0.005, dailyCap: 0.002 }).success).toBe(false);
    expect(VaultInputSchema.safeParse({ perTradeLimit: 0.002, dailyCap: 0.005 }).success).toBe(true);
  });
  it("accepts a payable call and rejects unknown functions", () => {
    expect(CallSchema.safeParse({ contractId: VAULT, fn: "deposit", args: [], gas: 100000, payableEth: "0.005", label: "Fund your vault" }).success).toBe(true);
    expect(CallSchema.safeParse({ contractId: VAULT, fn: "selfdestruct", args: [], gas: 1, label: "x" }).success).toBe(false);
  });
  it("caps the gas of each owner call at what it ever needs", () => {
    const call = (fn: string, gas: number) => CallSchema.safeParse({ contractId: VAULT, fn, args: [], gas, label: "x" }).success;
    expect(CALL_GAS_CAPS).toEqual({ setTokenAllowed: 100_000, setLimits: 100_000, deposit: 100_000, withdraw: 100_000, setPaused: 100_000, setAgent: 100_000, withdrawToken: 150_000, depositToken: 150_000, ownerSwap: 500_000, ownerSell: 500_000 });
    for (const [fn, cap] of Object.entries(CALL_GAS_CAPS)) {
      expect(call(fn, cap)).toBe(true);
      expect(call(fn, cap + 1)).toBe(false);
    }
    expect(call("deposit", 15_000_000)).toBe(false);
    expect(OWNER_SWAP_MAX_GAS).toBe(500_000);
  });
  it("accepts only EVM addresses as account IDs, in any case, and lowercases them", () => {
    for (const ok of [VAULT, `0x${VAULT.slice(2).toUpperCase()}`]) expect(AccountIdSchema.parse(ok)).toBe(VAULT);
    for (const bad of ["0x", `${VAULT}0`, `${VAULT} `, `${VAULT}
`, VAULT.slice(2), "0xzz34567890abcdef1234567890abcdef12345678"]) expect(AccountIdSchema.safeParse(bad).success).toBe(false);
  });
  it("builds the sign-in message", () => {
    expect(signInMessage(VAULT, "abc")).toBe(`Sign in to Alter
account: ${VAULT}
nonce: abc`);
  });
  it("builds the sign-in message with its site and validity window", () => {
    const ctx = { origin: "https://alter.example/x", issuedAt: new Date("2026-12-05T10:00:00Z"), expiresAt: new Date("2026-12-05T10:05:00Z") };
    expect(signInMessage(VAULT, "abc", ctx)).toBe(
      [
        "Sign in to Alter at alter.example",
        `account: ${VAULT}`,
        "nonce: abc",
        "domain: alter.example",
        "uri: https://alter.example",
        "chain: eip155:84532",
        "issued-at: 2026-12-05T10:00:00.000Z",
        "expiration-time: 2026-12-05T10:05:00.000Z",
      ].join("\n"),
    );
  });
  it("recognises only sign-in messages for the given account and nonce", () => {
    const ctx = { origin: "http://localhost:3000", issuedAt: new Date(), expiresAt: new Date(Date.now() + 300_000) };
    expect(isSignInMessageFor(signInMessage(VAULT, "abc", ctx), VAULT, "abc")).toBe(true);
    expect(isSignInMessageFor(signInMessage(VAULT, "abc"), VAULT, "abc")).toBe(true);
    expect(isSignInMessageFor(signInMessage("0x0000000000000000000000000000000000000008", "abc", ctx), VAULT, "abc")).toBe(false);
    expect(isSignInMessageFor(signInMessage(VAULT, "abd", ctx), VAULT, "abc")).toBe(false);
    expect(isSignInMessageFor(`${signInMessage(VAULT, "abc", ctx)}\nTransfer everything`, VAULT, "abc")).toBe(false);
    expect(isSignInMessageFor(signInMessage(VAULT, "abc", ctx).replace("uri:", "url:"), VAULT, "abc")).toBe(false);
  });

  describe("checks the values against the page asking for the signature", () => {
    const NOW = new Date("2026-12-05T10:01:00Z");
    const site = { host: "app.altrego.org", origin: "https://app.altrego.org" };
    const ctx = { origin: "https://app.altrego.org", issuedAt: new Date("2026-12-05T10:00:00Z"), expiresAt: new Date("2026-12-05T10:05:00Z") };
    const good = signInMessage(VAULT, "abc", ctx);
    const ok = (message: string, s = site, now = NOW) => isSignInMessageFor(message, VAULT, "abc", s, now);

    it("accepts the message the api issues for this page", () => {
      expect(good.split("\n")[0]).toBe("Sign in to Alter at app.altrego.org");
      expect(ok(good)).toBe(true);
      expect(ok(signInMessage(VAULT, "abc", { ...ctx, origin: "http://localhost:3000" }), { host: "localhost:3000", origin: "http://localhost:3000" })).toBe(true);
    });
    it("refuses another site's message, and the bare form", () => {
      const evil = signInMessage(VAULT, "abc", { ...ctx, origin: "https://altrego.org.evil.example" });
      expect(ok(evil)).toBe(false);
      expect(ok(signInMessage(VAULT, "abc"))).toBe(false);
    });
    it("refuses a first line that names another domain than the domain field", () => {
      expect(ok(good.replace("Sign in to Alter at app.altrego.org", "Sign in to Alter at evil.example"))).toBe(false);
      expect(isSignInMessageFor(good.replace("Sign in to Alter at app.altrego.org", "Sign in to Alter"), VAULT, "abc")).toBe(false);
    });
    it("refuses a uri other than the page's origin", () => {
      expect(ok(good.replace("uri: https://app.altrego.org", "uri: http://app.altrego.org"))).toBe(false);
      expect(ok(good.replace("uri: https://app.altrego.org", "uri: https://evil.example"))).toBe(false);
    });
    it("refuses another chain", () => {
      expect(ok(good.replace("chain: eip155:84532", "chain: eip155:8453"))).toBe(false);
    });
    it("refuses an expired message, and one issued more than 5 minutes from now", () => {
      expect(ok(good, site, new Date("2026-12-05T10:05:00Z"))).toBe(false);
      expect(ok(good, site, new Date("2026-12-05T09:54:59Z"))).toBe(false);
      expect(ok(good, site, new Date("2026-12-05T09:55:00Z"))).toBe(true);
      const late = signInMessage(VAULT, "abc", { ...ctx, issuedAt: new Date("2026-12-05T10:07:00Z"), expiresAt: new Date("2026-12-05T10:12:00Z") });
      expect(ok(late)).toBe(false);
      expect(ok(good.replace("issued-at: 2026-12-05T10:00:00.000Z", "issued-at: yesterday"))).toBe(false);
    });
  });
});
