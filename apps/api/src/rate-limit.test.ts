import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { buildApp } from "./app.js";
import { harness, SECRET, signIn, testAccount, type Harness } from "./test/helpers.js";

const a = testAccount("t7301");
const b = testAccount("t7302");
const tight = { max: 2, windowMs: 60_000 };

let h: Harness;
let cookieA: string;
let cookieB: string;
beforeAll(async () => {
  h = await harness([a, b], { rateLimits: { chat: tight, compile: tight, vault: tight } });
  cookieA = await signIn(h.app, a);
  cookieB = await signIn(h.app, b);
});
afterAll(() => h.close());

const post = (url: string, cookie: string, payload: object) => h.app.inject({ method: "POST", url, headers: { cookie }, payload });

describe("rate limits", () => {
  it.each([
    ["/chat", { messages: [{ role: "user", content: "hi" }] }],
    ["/cards/compile", { text: "buy the dip" }],
    ["/vault/register", { vaultAddress: "0x0000000000000000000000000000000000000001", txHash: `0x${"1".repeat(64)}` }],
  ])("%s answers 429 past its limit, per account", async (url, body) => {
    expect((await post(url, cookieA, body)).statusCode).not.toBe(429);
    expect((await post(url, cookieA, body)).statusCode).not.toBe(429);
    const over = await post(url, cookieA, body);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toMatch(/^Too many requests\. Try again in 1 minute\.$/);
    expect((await post(url, cookieB, body)).statusCode).not.toBe(429);
  });

  it("/auth/nonce is limited per client IP, whichever accounts it names", async () => {
    const SECRET = "proxy-secret-for-rate-limits";
    const h2 = await harness([a, b], { rateLimits: { nonce: tight }, proxySecret: SECRET });
    try {
      const nonce = (accountId: string, ip: string) =>
        h2.app.inject({ method: "POST", url: "/auth/nonce", headers: { "x-alter-proxy": SECRET, "x-alter-client-ip": ip }, payload: { accountId } });
      expect((await nonce(a.accountId, "203.0.113.1")).statusCode).toBe(200);
      expect((await nonce(b.accountId, "203.0.113.1")).statusCode).toBe(200);
      expect((await nonce(b.accountId, "203.0.113.1")).statusCode).toBe(429);
      expect((await nonce(a.accountId, "203.0.113.2")).statusCode).toBe(200);
    } finally {
      await h2.close();
    }
  });

  it("shares counts between api processes through Postgres", async () => {
    const h2 = await harness([a], { rateLimits: { chat: tight } });
    const replica = buildApp({ checkDb: h2.db.ping, db: h2.db.db, sessionSecret: SECRET, secureCookies: false, chain: h2.chain.ops, proxySecret: "", rateLimits: { chat: tight } });
    try {
      const cookie = await signIn(h2.app, a);
      const chat = (app: typeof replica) => app.inject({ method: "POST", url: "/chat", headers: { cookie }, payload: { messages: [{ role: "user", content: "hi" }] } });
      expect((await chat(h2.app)).statusCode).not.toBe(429);
      expect((await chat(replica)).statusCode).not.toBe(429);
      expect((await chat(h2.app)).statusCode).toBe(429);
      expect((await chat(replica)).statusCode).toBe(429);
      const [row] = (await h2.db.db.execute<{ count: number }>(sql`SELECT count FROM rate_limits WHERE key LIKE ${`%/chat|account:${a.accountId}`}`)).rows;
      expect(row?.count).toBe(4);
    } finally {
      await replica.close();
      await h2.close();
    }
  });

  it("starts a new window once the old one has passed", async () => {
    const h2 = await harness([a], { rateLimits: { chat: { max: 1, windowMs: 50 } } });
    try {
      const cookie = await signIn(h2.app, a);
      const chat = () => h2.app.inject({ method: "POST", url: "/chat", headers: { cookie }, payload: { messages: [{ role: "user", content: "hi" }] } });
      expect((await chat()).statusCode).not.toBe(429);
      expect((await chat()).statusCode).toBe(429);
      await new Promise((r) => setTimeout(r, 80));
      expect((await chat()).statusCode).not.toBe(429);
    } finally {
      await h2.close();
    }
  });
});
