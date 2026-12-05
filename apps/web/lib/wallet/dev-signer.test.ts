import { verifyMessageSignature } from "@alter/chain";
import { PrivateKey } from "@hashgraph/sdk";
import { describe, expect, it } from "vitest";
import { assertNoDevSigner } from "./build-guard";
import { handleDevSigner, type DevSignerEnv, type Executor } from "./dev-signer-server";
import { contractExecuteTx, freezeForPayer, toBase64 } from "./transactions";
import { signInMessage } from "@alter/core";
import { ContractExecuteTransaction, ContractId } from "@hiero-ledger/sdk";
import { encodeCall } from "./encode";
import type { OwnVault } from "./dev-signer-server";

const key = PrivateKey.generateED25519();
const DEV: DevSignerEnv = {
  NODE_ENV: "development",
  NEXT_PUBLIC_DEV_SIGNER: "1",
  DEV_SIGNER_ACCOUNT_ID: "0.0.6006",
  DEV_SIGNER_KEY: key.toStringDer(),
  DEV_SIGNER_CONTRACTS: "0.0.7001",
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

describe("dev signer route", () => {
  it("is a 404 outside development, even with the flag and a key", async () => {
    for (const NODE_ENV of ["production", "test", undefined]) {
      expect((await handleDevSigner(get(), { ...DEV, NODE_ENV }, neverRun)).status).toBe(404);
      expect((await handleDevSigner(post({ method: "hedera_signMessage" }), { ...DEV, NODE_ENV }, neverRun)).status).toBe(404);
    }
  });

  it("is a 404 in development without the flag", async () => {
    expect((await handleDevSigner(get(), { ...DEV, NEXT_PUBLIC_DEV_SIGNER: undefined }, neverRun)).status).toBe(404);
  });

  it("names its account but never returns the key", async () => {
    const res = await handleDevSigner(get(), DEV, neverRun);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ accountId: "0.0.6006" });
    expect(text).not.toContain(DEV.DEV_SIGNER_KEY!);
  });

  it("signs a message the way the api verifies a wallet's signature", async () => {
    const message = "Sign in to Alter\naccount: 0.0.6006\nnonce: abc";
    const res = await handleDevSigner(post({ method: "hedera_signMessage", params: { signerAccountId: "hedera:testnet:0.0.6006", message } }), DEV, neverRun);
    const { signatureMap } = (await res.json()) as { signatureMap: string };
    expect(verifyMessageSignature(message, signatureMap, key.publicKey)).toBe(true);
  });

  it("refuses to sign as another account or from another site", async () => {
    const other = await handleDevSigner(post({ method: "hedera_signMessage", params: { signerAccountId: "hedera:testnet:0.0.1", message: "x" } }), DEV, neverRun);
    expect(other.status).toBe(400);
    const cross = await handleDevSigner(
      post({ method: "hedera_signMessage", params: { signerAccountId: "hedera:testnet:0.0.6006", message: "x" } }, { "sec-fetch-site": "cross-site" }),
      DEV,
      neverRun,
    );
    expect(cross.status).toBe(403);
  });

  it("signs and executes a vault call paid by its account", async () => {
    const tx = freezeForPayer(contractExecuteTx({ contractId: "0.0.7001", fn: "setPaused", args: [true], gas: 150_000, label: "Pause" }, "0.0.7001"), "0.0.6006");
    let seen = false;
    const exec: Executor = async (signed) => {
      seen = true;
      const sigs = signed.getSignatures();
      expect([...sigs.values()].some((byTx) => [...byTx.values()].some((byKey) => byKey.get(key.publicKey)))).toBe(true);
      return { transactionId: signed.transactionId!.toString(), status: "SUCCESS" };
    };
    const res = await handleDevSigner(
      post({ method: "hedera_signAndExecuteTransaction", params: { signerAccountId: "hedera:testnet:0.0.6006", transactionList: toBase64(tx.toBytes()) } }),
      DEV,
      exec,
    );
    expect(res.status).toBe(200);
    expect(seen).toBe(true);
    expect(((await res.json()) as { transactionId: string }).transactionId).toBe(tx.transactionId!.toString());
  });

  it("refuses a transaction paid by someone else", async () => {
    const tx = freezeForPayer(contractExecuteTx({ contractId: "0.0.7001", fn: "setPaused", args: [true], gas: 150_000, label: "Pause" }, "0.0.7001"), "0.0.1");
    const res = await handleDevSigner(
      post({ method: "hedera_signAndExecuteTransaction", params: { signerAccountId: "hedera:testnet:0.0.6006", transactionList: toBase64(tx.toBytes()) } }),
      DEV,
      neverRun,
    );
    expect(res.status).toBe(400);
  });
});

const execute = (tx: { toBytes(): Uint8Array }, headers: Record<string, string> = {}) =>
  post({ method: "hedera_signAndExecuteTransaction", params: { signerAccountId: "hedera:testnet:0.0.6006", transactionList: toBase64(tx.toBytes()) } }, headers);
const ran: Executor = async (signed) => ({ transactionId: signed.transactionId!.toString(), status: "SUCCESS" });
/** A vault call built without the browser's own checks, as a hostile page could send it. */
const rawCall = (contractId: string, fn: "setPaused" | "setTokenAllowed", gas: number, data?: Uint8Array) =>
  freezeForPayer(
    new ContractExecuteTransaction()
      .setContractId(ContractId.fromString(contractId))
      .setGas(gas)
      .setFunctionParameters(data ?? encodeCall({ contractId, fn, args: fn === "setPaused" ? [true] : ["0x0000000000000000000000000000000000121246", true], gas, label: "x" }).data),
    "0.0.6006",
  );
const signMessage = (message: string, headers: Record<string, string> = {}) =>
  handleDevSigner(post({ method: "hedera_signMessage", params: { signerAccountId: "hedera:testnet:0.0.6006", message } }, headers), DEV, neverRun);

describe("dev signer limits", () => {
  it("answers only on localhost or 127.0.0.1", async () => {
    expect((await handleDevSigner(get(), DEV, neverRun)).status).toBe(200);
    const rebound = new Request("http://localhost:3000/api/dev-signer", { headers: { host: "evil.example:3000" } });
    expect((await handleDevSigner(rebound, DEV, neverRun)).status).toBe(403);
    expect((await signMessage("Sign in to Alter\naccount: 0.0.6006\nnonce: abc", { host: "attacker.test" })).status).toBe(403);
    expect((await signMessage("Sign in to Alter\naccount: 0.0.6006\nnonce: abc", { host: "127.0.0.1:3000" })).status).toBe(200);
  });

  it("signs only Alter's sign-in message for this account and this page", async () => {
    const now = Date.now();
    const valid = (origin: string, issuedAt = now) =>
      signInMessage("0.0.6006", "n".repeat(32), { origin, issuedAt: new Date(issuedAt), expiresAt: new Date(issuedAt + 300_000) });
    expect((await signMessage(valid("http://localhost:3000"))).status).toBe(200);
    expect((await signMessage("Transfer everything")).status).toBe(400);
    expect((await signMessage(valid("https://evil.example"))).status).toBe(400);
    expect((await signMessage(valid("http://localhost:3000", now - 3_600_000))).status).toBe(400);
    expect((await signMessage(signInMessage("0.0.1", "abc"))).status).toBe(400);
    const res = await signMessage("Transfer everything");
    expect(((await res.json()) as { error: string }).error).toMatch(/only signs Alter's sign-in message/);
  });

  it("calls only the contracts in DEV_SIGNER_CONTRACTS", async () => {
    const tx = rawCall("0.0.7002", "setPaused", 100_000);
    const res = await handleDevSigner(execute(tx), DEV, neverRun);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/DEV_SIGNER_CONTRACTS, not 0.0.7002/);
    expect((await handleDevSigner(execute(tx), { ...DEV, DEV_SIGNER_CONTRACTS: "0.0.7001, 0.0.7002" }, ran)).status).toBe(200);
  });

  it("without a list, calls only the dev account's own vault as the api reports it", async () => {
    const seen: string[] = [];
    const own: OwnVault = async (req, accountId) => (seen.push(`${accountId} ${req.headers.get("cookie")}`), "0.0.7001");
    const env = { ...DEV, DEV_SIGNER_CONTRACTS: undefined };
    const mine = rawCall("0.0.7001", "setPaused", 100_000);
    expect((await handleDevSigner(execute(mine, { cookie: "alter_session=x" }), env, ran, own)).status).toBe(200);
    expect(seen).toEqual(["0.0.6006 alter_session=x"]);
    const other = rawCall("0.0.9999", "setPaused", 100_000);
    expect((await handleDevSigner(execute(other), env, neverRun, own)).status).toBe(400);
    expect((await handleDevSigner(execute(mine), env, neverRun, async () => null)).status).toBe(400);
  });

  it("caps gas at the core caps and refuses functions that are not owner calls", async () => {
    expect((await handleDevSigner(execute(rawCall("0.0.7001", "setPaused", 150_000)), DEV, ran)).status).toBe(200);
    const heavy = await handleDevSigner(execute(rawCall("0.0.7001", "setPaused", 150_001)), DEV, neverRun);
    expect(heavy.status).toBe(400);
    expect(((await heavy.json()) as { error: string }).error).toMatch(/above the 150000 a setPaused call ever needs/);
    expect((await handleDevSigner(execute(rawCall("0.0.7001", "setTokenAllowed", 1_000_000)), DEV, ran)).status).toBe(200);
    expect((await handleDevSigner(execute(rawCall("0.0.7001", "setTokenAllowed", 15_000_000)), DEV, neverRun)).status).toBe(400);
    const unknown = rawCall("0.0.7001", "setPaused", 100_000, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect((await handleDevSigner(execute(unknown), DEV, neverRun)).status).toBe(400);
  });
});

describe("production build guard", () => {
  it("fails a production build or server when the dev signer's key or account is set", () => {
    expect(() => assertNoDevSigner("phase-production-build", { DEV_SIGNER_KEY: "302e..." })).toThrow(/DEV_SIGNER_KEY is set/);
    expect(() => assertNoDevSigner("phase-production-server", { DEV_SIGNER_ACCOUNT_ID: "0.0.6006" })).toThrow(/DEV_SIGNER_ACCOUNT_ID is set/);
    expect(() => assertNoDevSigner("phase-production-build", { DEV_SIGNER_KEY: "k", DEV_SIGNER_ACCOUNT_ID: "0.0.6006" })).toThrow(
      /DEV_SIGNER_KEY, DEV_SIGNER_ACCOUNT_ID are set/,
    );
    expect(() => assertNoDevSigner("phase-development-server", { DEV_SIGNER_KEY: "k", DEV_SIGNER_ACCOUNT_ID: "0.0.6006" })).not.toThrow();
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
