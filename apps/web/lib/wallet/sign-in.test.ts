import { signMessageAsWallet, verifyMessageSignature } from "@alter/chain";
import { signInMessage } from "@alter/core";
import { PrivateKey } from "@hashgraph/sdk";
import { describe, expect, it } from "vitest";
import type { Me } from "../types";
import { requestSignIn, signInSequence, type SignInDeps } from "./sign-in";

const ACCOUNT = "0.0.4242";
const CTX = { origin: "https://app.altrego.org", issuedAt: new Date("2026-12-05T00:00:00Z"), expiresAt: new Date("2026-12-05T00:05:00Z") };
const SITE = { host: "app.altrego.org", origin: "https://app.altrego.org" };
const NOW = () => new Date("2026-12-05T00:01:00Z");
const page = { site: SITE, now: NOW };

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
        { ...api.deps, ...page, signMessage: async (_id, message) => (signed.push(message), signMessageAsWallet(key, message)) },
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
    const shown = await requestSignIn(api.deps.post, ACCOUNT, SITE, NOW);
    await signInSequence({ ...api.deps, ...page, signMessage: async (_id, m) => signMessageAsWallet(key, m) }, ACCOUNT, shown);
    expect(api.calls).toEqual(["/auth/nonce", "/auth/verify", "/me"]);
  });

  it("fails when the wallet's key is not the account's key", async () => {
    const api = fakeApi(PrivateKey.generateED25519());
    const other = PrivateKey.generateED25519();
    await expect(signInSequence({ ...api.deps, ...page, signMessage: async (_id, m) => signMessageAsWallet(other, m) }, ACCOUNT)).rejects.toThrow(
      /does not match/,
    );
    expect(api.calls).toEqual(["/auth/nonce", "/auth/verify"]);
  });

  it("never sends an unexpected message to the wallet", async () => {
    const post = async <T,>() => ({ nonce: "a".repeat(32), message: "Transfer everything" }) as T;
    await expect(requestSignIn(post, ACCOUNT, SITE, NOW)).rejects.toThrow(/unexpected message/);
    const wrongAccount = async <T,>() => ({ nonce: "a".repeat(32), message: signInMessage("0.0.1", "a".repeat(32), CTX) }) as T;
    await expect(requestSignIn(wrongAccount, ACCOUNT, SITE, NOW)).rejects.toThrow(/unexpected message/);
  });

  it("checks the message's values against this page and this browser's clock", async () => {
    const nonce = "a".repeat(32);
    const serving = (ctx: typeof CTX) => async <T,>() => ({ nonce, message: signInMessage(ACCOUNT, nonce, ctx) }) as T;
    expect((await requestSignIn(serving(CTX), ACCOUNT, SITE, NOW)).message.split("\n")[0]).toBe("Sign in to Alter at app.altrego.org");
    const refused = [
      ["another site", serving({ ...CTX, origin: "https://app.altrego.org.evil.example" }), SITE, NOW],
      ["this site over http", serving({ ...CTX, origin: "http://app.altrego.org" }), SITE, NOW],
      ["the bare form", async <T,>() => ({ nonce, message: signInMessage(ACCOUNT, nonce) }) as T, SITE, NOW],
      ["an expired message", serving(CTX), SITE, () => new Date("2026-12-05T00:05:00Z")],
      ["a message issued far from this clock", serving(CTX), SITE, () => new Date("2026-12-04T23:54:00Z")],
      ["a message for another page", serving(CTX), { host: "localhost:3000", origin: "http://localhost:3000" }, NOW],
    ] as const;
    for (const [, post, site, now] of refused) {
      await expect(requestSignIn(post, ACCOUNT, site, now)).rejects.toThrow(/unexpected message/);
    }
    const mainnet = async <T,>() => ({ nonce, message: signInMessage(ACCOUNT, nonce, CTX).replace("hedera:testnet", "hedera:mainnet") }) as T;
    await expect(requestSignIn(mainnet, ACCOUNT, SITE, NOW)).rejects.toThrow(/unexpected message/);
  });

  it("refuses to sign outside a browser page", async () => {
    const post = async <T,>() => ({ nonce: "a".repeat(32), message: signInMessage(ACCOUNT, "a".repeat(32), CTX) }) as T;
    await expect(requestSignIn(post, ACCOUNT, undefined)).rejects.toThrow(/browser only/);
  });
});
