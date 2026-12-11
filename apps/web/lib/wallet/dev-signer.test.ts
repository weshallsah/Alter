import { signInMessage } from "@alter/core";
import { walletAbi } from "@alter/chain/abi";
import { encodeFunctionData, parseAbi, verifyMessage } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { assertNoDevSigner } from "./build-guard";
import { handleDevSigner, type DevSignerEnv, type Executor, type OwnVault } from "./dev-signer-server";

const key = generatePrivateKey();
const local = privateKeyToAccount(key);
const ACCOUNT = local.address.toLowerCase();
const VAULT = "0x0000000000000000000000000000000000001b59";
const OTHER = "0x0000000000000000000000000000000000001b5a";
const TOKEN = "0x0000000000000000000000000000000000121246";
const DEV: DevSignerEnv = {
  NODE_ENV: "development",
  NEXT_PUBLIC_DEV_SIGNER: "1",
  DEV_SIGNER_KEY: key,
  DEV_SIGNER_CONTRACTS: VAULT,
};

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/dev-signer", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    body: JSON.stringify(body),
  });
const get = () => new Request("http://localhost:3000/api/dev-signer");
const neverRun: Executor = async () => {
  throw new Error("must not execute");
};
const ran: Executor = async () => ({ transactionId: "0xhash", status: "success" });

const send = (to: string, data: string, gas: number, value = "0", headers: Record<string, string> = {}) =>
  post({ method: "eth_sendTransaction", params: { account: ACCOUNT, to, data, value, gas: String(gas) } }, headers);
const fn = (name: "setPaused" | "setTokenAllowed" | "deposit") =>
  encodeFunctionData({ abi: walletAbi, functionName: name, args: name === "setPaused" ? [true] : name === "deposit" ? [] : [TOKEN, true] } as never);
const signMessage = (message: string, headers: Record<string, string> = {}) =>
  handleDevSigner(post({ method: "personal_sign", params: { account: ACCOUNT, message } }, headers), DEV, neverRun);

describe("dev signer route", () => {
  it("is a 404 outside development, even with the flag and a key", async () => {
    for (const NODE_ENV of ["production", "test", undefined]) {
      expect((await handleDevSigner(get(), { ...DEV, NODE_ENV }, neverRun)).status).toBe(404);
      expect((await handleDevSigner(post({ method: "personal_sign" }), { ...DEV, NODE_ENV }, neverRun)).status).toBe(404);
    }
  });

  it("is a 404 in development without the flag", async () => {
    expect((await handleDevSigner(get(), { ...DEV, NEXT_PUBLIC_DEV_SIGNER: undefined }, neverRun)).status).toBe(404);
  });

  it("names its account but never returns the key", async () => {
    const text = await (await handleDevSigner(get(), DEV, neverRun)).text();
    expect(JSON.parse(text)).toEqual({ accountId: ACCOUNT });
    expect(text).not.toContain(key);
  });

  it("refuses a key that does not belong to DEV_SIGNER_ADDRESS", async () => {
    const res = await handleDevSigner(get(), { ...DEV, DEV_SIGNER_ADDRESS: OTHER }, neverRun);
    expect(res.status).toBe(503);
    expect((await handleDevSigner(get(), { ...DEV, DEV_SIGNER_ADDRESS: ACCOUNT }, neverRun)).status).toBe(200);
  });

  it("signs a sign-in message the way the api verifies a wallet's signature", async () => {
    const message = signInMessage(ACCOUNT, "n".repeat(32), { origin: "http://localhost:3000", issuedAt: new Date(), expiresAt: new Date(Date.now() + 300_000) });
    const res = await signMessage(message);
    const { signature } = (await res.json()) as { signature: `0x${string}` };
    expect(await verifyMessage({ address: ACCOUNT as `0x${string}`, message, signature })).toBe(true);
  });

  it("refuses to sign as another account or from another site", async () => {
    const other = await handleDevSigner(post({ method: "personal_sign", params: { account: OTHER, message: "x" } }), DEV, neverRun);
    expect(other.status).toBe(400);
    const cross = await handleDevSigner(post({ method: "personal_sign", params: { account: ACCOUNT, message: "x" } }, { "sec-fetch-site": "cross-site" }), DEV, neverRun);
    expect(cross.status).toBe(403);
  });

  it("sends a vault call from its account and returns the hash", async () => {
    let seen: unknown;
    const exec: Executor = async (tx) => ((seen = tx), { transactionId: "0xabc", status: "success" });
    const res = await handleDevSigner(send(VAULT, fn("setPaused"), 100_000), DEV, exec);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ transactionId: "0xabc", status: "success" });
    expect(seen).toMatchObject({ from: ACCOUNT, to: VAULT, value: 0n, gas: 100_000n });
  });

  it("answers 422 with the hash and revert data when the transaction reverts", async () => {
    const exec: Executor = async () => ({ transactionId: "0xdead", status: "reverted", revert: "0x30cd7471" });
    const res = await handleDevSigner(send(VAULT, fn("setPaused"), 100_000), DEV, exec);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ txId: "0xdead", revert: "0x30cd7471" });
  });
});

describe("dev signer limits", () => {
  it("answers only on localhost or 127.0.0.1", async () => {
    expect((await handleDevSigner(get(), DEV, neverRun)).status).toBe(200);
    const rebound = new Request("http://localhost:3000/api/dev-signer", { headers: { host: "evil.example:3000" } });
    expect((await handleDevSigner(rebound, DEV, neverRun)).status).toBe(403);
    const msg = `Sign in to Alter\naccount: ${ACCOUNT}\nnonce: abc`;
    expect((await signMessage(msg, { host: "attacker.test" })).status).toBe(403);
    expect((await signMessage(msg, { host: "127.0.0.1:3000" })).status).toBe(200);
  });

  it("signs only Alter's sign-in message for this account and this page", async () => {
    const now = Date.now();
    const valid = (origin: string, issuedAt = now) =>
      signInMessage(ACCOUNT, "n".repeat(32), { origin, issuedAt: new Date(issuedAt), expiresAt: new Date(issuedAt + 300_000) });
    expect((await signMessage(valid("http://localhost:3000"))).status).toBe(200);
    expect((await signMessage("Transfer everything")).status).toBe(400);
    expect((await signMessage(valid("https://evil.example"))).status).toBe(400);
    expect((await signMessage(valid("http://localhost:3000", now - 3_600_000))).status).toBe(400);
    expect((await signMessage(signInMessage(OTHER, "abc"))).status).toBe(400);
    const res = await signMessage("Transfer everything");
    expect(((await res.json()) as { error: string }).error).toMatch(/only signs Alter's sign-in message/);
  });

  it("calls only the contracts in DEV_SIGNER_CONTRACTS", async () => {
    const res = await handleDevSigner(send(OTHER, fn("setPaused"), 100_000), DEV, neverRun);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(new RegExp(`DEV_SIGNER_CONTRACTS, not ${OTHER}`));
    const both = { ...DEV, DEV_SIGNER_CONTRACTS: `${VAULT}, ${OTHER}` };
    expect((await handleDevSigner(send(OTHER, fn("setPaused"), 100_000), both, ran)).status).toBe(200);
  });

  it("without a list, calls only the dev account's own vault as the api reports it", async () => {
    const seen: string[] = [];
    const own: OwnVault = async (req, account) => (seen.push(`${account} ${req.headers.get("cookie")}`), VAULT);
    const env = { ...DEV, DEV_SIGNER_CONTRACTS: undefined };
    expect((await handleDevSigner(send(VAULT, fn("setPaused"), 100_000, "0", { cookie: "alter_session=x" }), env, ran, own)).status).toBe(200);
    expect(seen).toEqual([`${ACCOUNT} alter_session=x`]);
    expect((await handleDevSigner(send(OTHER, fn("setPaused"), 100_000), env, neverRun, own)).status).toBe(400);
    expect((await handleDevSigner(send(VAULT, fn("setPaused"), 100_000), env, neverRun, async () => null)).status).toBe(400);
  });

  it("caps gas at the core caps and refuses functions that are not owner calls", async () => {
    expect((await handleDevSigner(send(VAULT, fn("setPaused"), 100_000), DEV, ran)).status).toBe(200);
    const heavy = await handleDevSigner(send(VAULT, fn("setPaused"), 100_001), DEV, neverRun);
    expect(heavy.status).toBe(400);
    expect(((await heavy.json()) as { error: string }).error).toMatch(/above the 100000 a setPaused call ever needs/);
    expect((await handleDevSigner(send(VAULT, fn("setTokenAllowed"), 15_000_000), DEV, neverRun)).status).toBe(400);
    expect((await handleDevSigner(send(VAULT, "0xdeadbeef", 100_000), DEV, neverRun)).status).toBe(400);
  });

  it("sends ETH only with deposit", async () => {
    expect((await handleDevSigner(send(VAULT, fn("deposit"), 100_000, "1000"), DEV, ran)).status).toBe(200);
    expect((await handleDevSigner(send(VAULT, fn("setPaused"), 100_000, "1000"), DEV, neverRun)).status).toBe(400);
  });

  it("allows an ERC-20 transfer only into an allowed vault", async () => {
    const transfer = (to: string) => encodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]), functionName: "transfer", args: [to as `0x${string}`, 5n] });
    expect((await handleDevSigner(send(TOKEN, transfer(VAULT), 100_000), DEV, ran)).status).toBe(200);
    expect((await handleDevSigner(send(TOKEN, transfer(OTHER), 100_000), DEV, neverRun)).status).toBe(400);
  });
});

describe("production build guard", () => {
  it("fails a production build or server when the dev signer's key or account is set", () => {
    expect(() => assertNoDevSigner("phase-production-build", { DEV_SIGNER_KEY: "0xabc" })).toThrow(/DEV_SIGNER_KEY is set/);
    expect(() => assertNoDevSigner("phase-production-server", { DEV_SIGNER_ADDRESS: VAULT })).toThrow(/DEV_SIGNER_ADDRESS is set/);
    expect(() => assertNoDevSigner("phase-production-build", { DEV_SIGNER_KEY: "k", DEV_SIGNER_ADDRESS: VAULT })).toThrow(/DEV_SIGNER_KEY, DEV_SIGNER_ADDRESS are set/);
    expect(() => assertNoDevSigner("phase-development-server", { DEV_SIGNER_KEY: "k", DEV_SIGNER_ADDRESS: VAULT })).not.toThrow();
  });
  it("fails a production build or server when NEXT_PUBLIC_DEV_SIGNER is set", () => {
    expect(() => assertNoDevSigner("phase-production-build", { NEXT_PUBLIC_DEV_SIGNER: "1" })).toThrow(/NEXT_PUBLIC_DEV_SIGNER/);
    expect(() => assertNoDevSigner("phase-production-server", { NEXT_PUBLIC_DEV_SIGNER: "0" })).toThrow(/NEXT_PUBLIC_DEV_SIGNER/);
  });
  it("allows development, and production without the flag", () => {
    expect(() => assertNoDevSigner("phase-development-server", { NEXT_PUBLIC_DEV_SIGNER: "1" })).not.toThrow();
    expect(() => assertNoDevSigner("phase-production-build", {})).not.toThrow();
  });
  it("is wired into next.config", async () => {
    const prev = process.env.NEXT_PUBLIC_DEV_SIGNER;
    process.env.NEXT_PUBLIC_DEV_SIGNER = "1";
    try {
      const { default: config } = await import("../../next.config");
      expect(() => config("phase-production-build")).toThrow(/NEXT_PUBLIC_DEV_SIGNER/);
      expect(() => config("phase-development-server")).not.toThrow();
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_DEV_SIGNER;
      else process.env.NEXT_PUBLIC_DEV_SIGNER = prev;
    }
  });
});
