import { verifyMessageSignature } from "@alter/chain";
import { PrivateKey } from "@hashgraph/sdk";
import { describe, expect, it } from "vitest";
import { assertNoDevSigner } from "./build-guard";
import { handleDevSigner, type DevSignerEnv, type Executor } from "./dev-signer-server";
import { contractExecuteTx, freezeForPayer, toBase64 } from "./transactions";

const key = PrivateKey.generateED25519();
const DEV: DevSignerEnv = {
  NODE_ENV: "development",
  NEXT_PUBLIC_DEV_SIGNER: "1",
  DEV_SIGNER_ACCOUNT_ID: "0.0.6006",
  DEV_SIGNER_KEY: key.toStringDer(),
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

describe("production build guard", () => {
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
