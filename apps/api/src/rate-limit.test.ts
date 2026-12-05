import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harness, signIn, testAccount, type Harness } from "./test/helpers.js";

const a = testAccount("0.0.7301");
const b = testAccount("0.0.7302");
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
    ["/vault", { perTradeLimit: 2, dailyCap: 10 }],
  ])("%s answers 429 past its limit, per account", async (url, body) => {
    expect((await post(url, cookieA, body)).statusCode).not.toBe(429);
    expect((await post(url, cookieA, body)).statusCode).not.toBe(429);
    const over = await post(url, cookieA, body);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toMatch(/^Too many requests\. Try again in 1 minute\.$/);
    expect((await post(url, cookieB, body)).statusCode).not.toBe(429);
  });

  it("/auth/nonce answers 429 past its limit for one account, not for another", async () => {
    const h2 = await harness([a, b], { rateLimits: { nonce: tight } });
    try {
      const nonce = (accountId: string) => h2.app.inject({ method: "POST", url: "/auth/nonce", payload: { accountId } });
      expect((await nonce(a.accountId)).statusCode).toBe(200);
      expect((await nonce(a.accountId)).statusCode).toBe(200);
      expect((await nonce(a.accountId)).statusCode).toBe(429);
      expect((await nonce(b.accountId)).statusCode).toBe(200);
    } finally {
      await h2.close();
    }
  });
});
