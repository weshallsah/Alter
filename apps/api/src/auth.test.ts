import { signMessageAsWallet } from "@alter/chain";
import { isSignInMessageFor } from "@alter/core";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { hashSessionId } from "./session.js";
import { harness, RELAXED, SECRET, signIn, testAccount, type Harness } from "./test/helpers.js";

const ed = testAccount("auth-a");
const ecdsa = testAccount("auth-b");
const other = testAccount("auth-c");
const stranger = testAccount("auth-d");

let h: Harness;
beforeAll(async () => {
  h = await harness();
});
afterAll(() => h.close());

async function nonceFor(accountId: string) {
  const res = await h.app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId } });
  expect(res.statusCode).toBe(200);
  return res.json() as { nonce: string; message: string };
}

const verify = (accountId: string, nonce: string, signature: string) =>
  h.app.inject({ method: "POST", url: "/auth/verify", payload: { accountId, nonce, signature } });
const sign = (key: `0x${string}`, message: string) => signMessageAsWallet(key, message);

describe("POST /auth/nonce", () => {
  it("returns a fresh nonce and the exact message to sign", async () => {
    const a = await nonceFor(ed.accountId);
    const b = await nonceFor(ed.accountId);
    expect(a.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(a.nonce).not.toBe(b.nonce);
    const lines = a.message.split("\n");
    expect(lines.slice(0, 6)).toEqual([
      "Sign in to Alter at localhost:3000",
      `account: ${ed.accountId}`,
      `nonce: ${a.nonce}`,
      "domain: localhost:3000",
      "uri: http://localhost:3000",
      "chain: eip155:84532",
    ]);
    const issued = Date.parse(lines[6]!.replace("issued-at: ", ""));
    const expires = Date.parse(lines[7]!.replace("expiration-time: ", ""));
    expect(Math.abs(issued - Date.now())).toBeLessThan(5000);
    expect(expires - issued).toBe(5 * 60_000);
    expect(lines).toHaveLength(8);
  });

  it("names the configured app origin", async () => {
    const app = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, chain: h.chain.ops, rateLimits: RELAXED, appOrigin: "https://alter.example/some/path" });
    const { message } = (await app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: ed.accountId } })).json();
    expect(message).toMatch(/^Sign in to Alter at alter\.example\n/);
    expect(message).toContain("\ndomain: alter.example\nuri: https://alter.example\n");
    expect(isSignInMessageFor(message, ed.accountId, message.split("\n")[2].slice(7), { host: "alter.example", origin: "https://alter.example" })).toBe(true);
    await app.close();
  });

  it("rejects a bad account ID", async () => {
    const res = await h.app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: "abc" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("validation_error");
  });
});

describe("POST /auth/verify", () => {
  it.each([
    ["first", ed],
    ["second", ecdsa],
  ])("signs in the %s wallet and sets an httpOnly cookie", async (_name, account) => {
    const { nonce, message } = await nonceFor(account.accountId);
    const res = await verify(account.accountId, nonce, await sign(account.key, message));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ accountId: account.accountId, vault: null });
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/^alter_session=[0-9a-f]{64}\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/);
    expect(cookie).not.toContain("Secure");

    const me = await h.app.inject({ method: "GET", url: "/me", headers: { cookie: cookie.split(";")[0]! } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ accountId: account.accountId, evmAddress: account.accountId, vault: null });
  });

  it("accepts the address in any case and lowercases it for the session", async () => {
    const { nonce, message } = await nonceFor(ed.accountId);
    const checksummedStyle = `0x${ed.accountId.slice(2).toUpperCase()}`;
    const res = await verify(checksummedStyle, nonce, await sign(ed.key, message));
    expect(res.statusCode).toBe(200);
    expect(res.json().accountId).toBe(ed.accountId);
  });

  it("fails when the signature is from a different account's key", async () => {
    const { nonce, message } = await nonceFor(other.accountId);
    const res = await verify(other.accountId, nonce, await sign(ed.key, message));
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatch(/does not match the wallet 0x/);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("fails for a nonce issued to another account", async () => {
    const { nonce, message } = await nonceFor(other.accountId);
    const res = await verify(ed.accountId, nonce, await sign(ed.key, message.replace(other.accountId, ed.accountId)));
    expect(res.statusCode).toBe(401);
  });

  it("uses each nonce once, and spends it even on a failed attempt", async () => {
    const { nonce, message } = await nonceFor(ed.accountId);
    const good = await sign(ed.key, message);
    expect((await verify(ed.accountId, nonce, good)).statusCode).toBe(200);
    expect((await verify(ed.accountId, nonce, good)).statusCode).toBe(401);

    const second = await nonceFor(ed.accountId);
    expect((await verify(ed.accountId, second.nonce, await sign(stranger.key, second.message))).statusCode).toBe(401);
    expect((await verify(ed.accountId, second.nonce, await sign(ed.key, second.message))).statusCode).toBe(401);
  });

  it("refuses an expired nonce", async () => {
    const { nonce, message } = await nonceFor(ed.accountId);
    await h.db.db.update(schema.authNonces).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.authNonces.nonce, nonce));
    const res = await verify(ed.accountId, nonce, await sign(ed.key, message));
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatch(/expired/);
  });

  it("answers 404-free: a nonce is issued for any well-formed address, with no chain read", async () => {
    const h2 = await harness([], { chain: { readWallet: async () => Promise.reject(new Error("must not be called")) } });
    try {
      const res = await h2.app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: stranger.accountId } });
      expect(res.statusCode).toBe(200);
    } finally {
      await h2.close();
    }
  });

  it("accepts only a signature over the exact message issued for the nonce", async () => {
    const { nonce, message } = await nonceFor(ed.accountId);
    const legacy = `Sign in to Alter\naccount: ${ed.accountId}\nnonce: ${nonce}`;
    expect((await verify(ed.accountId, nonce, await sign(ed.key, legacy))).statusCode).toBe(401);
    const again = await nonceFor(ed.accountId);
    const later = again.message.replace(/expiration-time: .*$/, "expiration-time: 2099-01-01T00:00:00.000Z");
    expect((await verify(ed.accountId, again.nonce, await sign(ed.key, later))).statusCode).toBe(401);
    const third = await nonceFor(ed.accountId);
    const elsewhere = third.message.replace("domain: localhost:3000", "domain: evil.example");
    expect((await verify(ed.accountId, third.nonce, await sign(ed.key, elsewhere))).statusCode).toBe(401);
    expect(message).not.toBe(legacy);
  });

  it("rejects an account that is not an address", async () => {
    const res = await h.app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: "7001" } });
    expect(res.statusCode).toBe(400);
  });

  it("rejects garbage signatures with 400 or 401", async () => {
    const { nonce } = await nonceFor(ed.accountId);
    expect((await verify(ed.accountId, nonce, "0x1234")).statusCode).toBe(401);
    const second = await nonceFor(ed.accountId);
    expect((await verify(ed.accountId, second.nonce, "not-hex")).statusCode).toBe(400);
  });
});

describe("session cookie", () => {
  it("401 without a cookie, 200 with one", async () => {
    expect((await h.app.inject({ method: "GET", url: "/me" })).statusCode).toBe(401);
    const cookie = await signIn(h.app, ed);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("ignores a cookie whose HMAC was tampered with or signed with another secret", async () => {
    const cookie = await signIn(h.app, ed);
    const [name, value] = cookie.split("=");
    const [id] = value!.split(".");
    const forged = `${name}=${id}.AAAA${value!.split(".")[1]!.slice(4)}`;
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: forged } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: `alter_session=${id}` } })).statusCode).toBe(401);
  });

  it("expires with its row", async () => {
    const cookie = await signIn(h.app, ed);
    const id = cookie.split("=")[1]!.split(".")[0]!;
    await h.db.db.update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.sessions.id, hashSessionId(id)));
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).statusCode).toBe(401);
  });

  it("stores only the sha256 of the session id", async () => {
    const cookie = await signIn(h.app, ecdsa);
    const id = cookie.split("=")[1]!.split(".")[0]!;
    const rows = await h.db.db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.accountId, ecdsa.accountId));
    expect(rows.map((r) => r.id)).toContain(hashSessionId(id));
    expect(rows.map((r) => r.id)).not.toContain(id);
  });

  it("sweeps expired sessions and spent or expired nonces when a nonce is issued", async () => {
    const past = new Date(Date.now() - 1000);
    const live = await signIn(h.app, other);
    await h.db.db.insert(schema.sessions).values([
      { id: "old-1", accountId: other.accountId, expiresAt: past },
      { id: "old-2", accountId: other.accountId, expiresAt: past },
    ]);
    await h.db.db.insert(schema.authNonces).values([
      { nonce: "expired-nonce-0000", accountId: other.accountId, expiresAt: past },
      { nonce: "spent-nonce-000000", accountId: other.accountId, expiresAt: new Date(Date.now() + 60_000), usedAt: new Date() },
    ]);
    const fresh = await nonceFor(other.accountId);
    const sessionIds = (await h.db.db.select({ id: schema.sessions.id }).from(schema.sessions)).map((r) => r.id);
    expect(sessionIds).not.toContain("old-1");
    expect(sessionIds).not.toContain("old-2");
    const nonces = (await h.db.db.select({ n: schema.authNonces.nonce }).from(schema.authNonces)).map((r) => r.n);
    expect(nonces).not.toContain("expired-nonce-0000");
    expect(nonces).not.toContain("spent-nonce-000000");
    expect(nonces).toContain(fresh.nonce);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: live } })).statusCode).toBe(200);
  });

  it("logout deletes the session and clears the cookie", async () => {
    const cookie = await signIn(h.app, ed);
    const res = await h.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(String(res.headers["set-cookie"])).toMatch(/^alter_session=; .*Max-Age=0$/);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: "/auth/logout" })).statusCode).toBe(401);
  });

  it("is Secure when asked (production)", async () => {
    const app = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, secureCookies: true, chain: h.chain.ops, rateLimits: RELAXED });
    const cookie = await app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: ed.accountId } });
    const { nonce, message } = cookie.json();
    const res = await app.inject({
      method: "POST",
      url: "/auth/verify",
      payload: { accountId: ed.accountId, nonce, signature: await sign(ed.key, message) },
    });
    const set = String(res.headers["set-cookie"]);
    expect(set).toMatch(/^__Host-alter_session=[0-9a-f]{64}\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=604800$/);
    const cookie2 = set.split(";")[0]!;
    expect((await app.inject({ method: "GET", url: "/me", headers: { cookie: cookie2 } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/me", headers: { cookie: cookie2.replace("__Host-", "") } })).statusCode).toBe(401);
    await app.close();
  });

  it("is Secure with COOKIE_SECURE=1, and keeps a configured name", async () => {
    process.env.COOKIE_SECURE = "1";
    try {
      const app = buildApp({ checkDb: h.db.ping, db: h.db.db, sessionSecret: SECRET, chain: h.chain.ops, rateLimits: RELAXED, sessionCookieName: "alter_s" });
      const cookie = await signIn(app, ed);
      expect(cookie).toMatch(/^alter_s=/);
      expect((await app.inject({ method: "GET", url: "/me", headers: { cookie } })).statusCode).toBe(200);
      const res = await app.inject({ method: "POST", url: "/auth/logout", headers: { cookie } });
      expect(String(res.headers["set-cookie"])).toMatch(/^alter_s=; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=0$/);
      await app.close();
    } finally {
      delete process.env.COOKIE_SECURE;
    }
  });

  it("sign-in answers 503 without SESSION_SECRET", async () => {
    const app = buildApp({ checkDb: h.db.ping, db: h.db.db, chain: h.chain.ops, rateLimits: RELAXED });
    expect((await app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId: ed.accountId } })).statusCode).toBe(503);
    await app.close();
  });
});
