import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { signInMessage } from "@alter/core";
import { identityOf, signMessageAsWallet, verifyMessageSignature } from "./auth.js";

const key = generatePrivateKey();
const account = privateKeyToAccount(key);
const message = signInMessage(account.address.toLowerCase(), "abcdefabcdefabcdef", {
  origin: "https://alter.example",
  issuedAt: new Date("2026-12-05T10:00:00Z"),
  expiresAt: new Date("2026-12-05T10:05:00Z"),
});

describe("sign-in verification (EIP-191 personal_sign)", () => {
  it("accepts the signer's own signature, with the address in any case", async () => {
    const signature = await signMessageAsWallet(key, message);
    expect(signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(await verifyMessageSignature(message, signature, account.address)).toBe(true);
    expect(await verifyMessageSignature(message, signature, account.address.toLowerCase())).toBe(true);
    expect(await verifyMessageSignature(message, signature, account.address.toUpperCase().replace("0X", "0x"))).toBe(true);
  });

  it("refuses another message, another signer and another address", async () => {
    const signature = await signMessageAsWallet(key, message);
    expect(await verifyMessageSignature(`${message}\nTransfer everything`, signature, account.address)).toBe(false);
    const other = privateKeyToAccount(generatePrivateKey());
    expect(await verifyMessageSignature(message, signature, other.address)).toBe(false);
    expect(await verifyMessageSignature(message, await signMessageAsWallet(generatePrivateKey(), message), account.address)).toBe(false);
  });

  it("is false, never a throw, for malformed input", async () => {
    expect(await verifyMessageSignature(message, "0x1234", account.address)).toBe(false);
    expect(await verifyMessageSignature(message, "not hex", account.address)).toBe(false);
    expect(await verifyMessageSignature(message, "", account.address)).toBe(false);
    expect(await verifyMessageSignature(message, await signMessageAsWallet(key, message), "not-an-address")).toBe(false);
    expect(await verifyMessageSignature(message, await signMessageAsWallet(key, message), "")).toBe(false);
  });

  it("makes the signature the wallet-side format: 65 bytes over the EIP-191 prefixed message", async () => {
    const direct = await account.signMessage({ message });
    expect(await signMessageAsWallet(key, message)).toBe(direct);
  });
});

describe("identityOf", () => {
  it("lowercases an address into both identity fields", () => {
    const upper = account.address.toUpperCase().replace("0X", "0x");
    expect(identityOf(upper)).toEqual({ accountId: account.address.toLowerCase(), evmAddress: account.address.toLowerCase() });
  });
  it("refuses anything that is not an address", () => {
    expect(() => identityOf("not-an-address")).toThrow(/not an EVM address/);
    expect(() => identityOf("")).toThrow();
  });
});
