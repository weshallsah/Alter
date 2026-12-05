import { signMessageAsWallet, verifyMessageSignature } from "@alter/chain";
import { signInMessage } from "@alter/core";
import { PrivateKey } from "@hashgraph/sdk";
import { describe, expect, it } from "vitest";
import type { Me } from "../types";
import { requestSignIn, signInSequence, type SignInDeps } from "./sign-in";

const ACCOUNT = "0.0.4242";
const CTX = { origin: "https://app.altrego.org", issuedAt: new Date("2026-12-05T00:00:00Z"), expiresAt: new Date("2026-12-05T00:05:00Z") };

/** A stand-in for apps/api's /auth routes: same message, same signature check, a session cookie. */
function fakeApi(key: PrivateKey) {
  const nonces = new Set<string>();
  const calls: string[] = [];
  let session: string | null = null;
  const me: Me = { accountId: ACCOUNT, evmAddress: "0x0000000000000000000000000000000000001092", vault: null };
  const deps: Pick<SignInDeps, "post" | "get"> = {
    async post<T>(path: string, body: unknown) {
      calls.push(path);
      const b = body as { accountId: string; nonce: string; signatureMap: string };
      if (path === "/auth/nonce") {
        const nonce = `n${nonces.size}`.padEnd(32, "0");
        nonces.add(nonce);
        return { nonce, message: signInMessage(b.accountId, nonce, CTX) } as T;
      }
      if (path === "/auth/verify") {
        if (!nonces.delete(b.nonce)) throw new Error("This sign-in request has expired or was already used. Start again.");
        if (!verifyMessageSignature(signInMessage(b.accountId, b.nonce, CTX), b.signatureMap, key.publicKey)) {
          throw new Error(`The signature does not match the key of account ${b.accountId}.`);
        }
        session = b.accountId;
        return { accountId: b.accountId, vault: null } as T;
      }
      throw new Error(`unexpected POST ${path}`);
    },
    async get<T>(path: string) {
      calls.push(path);
      if (path !== "/me" || session !== ACCOUNT) throw new Error("Sign in first.");
      return me as T;
    },
  };
  return { deps, calls, me };
}

describe("sign-in sequence", () => {
  for (const [name, make] of [["ED25519", () => PrivateKey.generateED25519()], ["ECDSA", () => PrivateKey.generateECDSA()]] as const) {
    it(`nonce, wallet signature, verify, then /me (${name})`, async () => {
      const key = make();
      const api = fakeApi(key);
      const signed: string[] = [];
      const me = await signInSequence(
        { ...api.deps, signMessage: async (_id, message) => (signed.push(message), signMessageAsWallet(key, message)) },
        ACCOUNT,
      );
      expect(me).toEqual(api.me);
      expect(api.calls).toEqual(["/auth/nonce", "/auth/verify", "/me"]);
      expect(signed).toEqual([signInMessage(ACCOUNT, "n0".padEnd(32, "0"), CTX)]);
    });
  }

  it("signs the message the tray showed, without a second nonce", async () => {
    const key = PrivateKey.generateED25519();
    const api = fakeApi(key);
    const shown = await requestSignIn(api.deps.post, ACCOUNT);
    await signInSequence({ ...api.deps, signMessage: async (_id, m) => signMessageAsWallet(key, m) }, ACCOUNT, shown);
    expect(api.calls).toEqual(["/auth/nonce", "/auth/verify", "/me"]);
  });

  it("fails when the wallet's key is not the account's key", async () => {
    const api = fakeApi(PrivateKey.generateED25519());
    const other = PrivateKey.generateED25519();
    await expect(signInSequence({ ...api.deps, signMessage: async (_id, m) => signMessageAsWallet(other, m) }, ACCOUNT)).rejects.toThrow(
      /does not match/,
    );
    expect(api.calls).toEqual(["/auth/nonce", "/auth/verify"]);
  });

  it("never sends an unexpected message to the wallet", async () => {
    const post = async <T,>() => ({ nonce: "a".repeat(32), message: "Transfer everything" }) as T;
    await expect(requestSignIn(post, ACCOUNT)).rejects.toThrow(/unexpected message/);
    const wrongAccount = async <T,>() => ({ nonce: "a".repeat(32), message: signInMessage("0.0.1", "a".repeat(32)) }) as T;
    await expect(requestSignIn(wrongAccount, ACCOUNT)).rejects.toThrow(/unexpected message/);
  });
});
