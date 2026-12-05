import { afterEach, describe, expect, it } from "vitest";
import { proxySecretMatches } from "./proxy.js";
import { harness, signIn, testAccount, type Harness } from "./test/helpers.js";

const a = testAccount("0.0.7401");
const SECRET = "proxy-secret-0123456789";
const tight = { max: 2, windowMs: 60_000 };

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const req = (url: string, headers: Record<string, string> = {}, method: "GET" | "POST" = "GET") =>
  h!.app.inject({ method, url, headers, ...(method === "POST" ? { payload: { messages: [{ role: "user", content: "hi" }] } } : {}) });

describe("proxy secret", () => {
  it("compares in constant time and refuses anything but the exact secret", () => {
    expect(proxySecretMatches(SECRET, SECRET)).toBe(true);
    expect(proxySecretMatches(`${SECRET}x`, SECRET)).toBe(false);
    expect(proxySecretMatches("", SECRET)).toBe(false);
    expect(proxySecretMatches(undefined, SECRET)).toBe(false);
    expect(proxySecretMatches([SECRET], SECRET)).toBe(false);
  });

  it("answers 403 without the secret, except /health", async () => {
    h = await harness([a], { proxySecret: SECRET });
    expect((await req("/health")).statusCode).toBe(200);
    expect((await req("/health?x=1")).statusCode).toBe(200);
    for (const headers of [{}, { "x-alter-proxy": "wrong" }] as Record<string, string>[]) {
      const res = await req("/me", headers);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe("This API answers only the Alter dashboard.");
      expect((await req("/network", headers)).statusCode).toBe(403);
      expect((await h.app.inject({ method: "POST", url: "/auth/nonce", headers, payload: { accountId: a.accountId } })).statusCode).toBe(403);
    }
    expect((await req("/me", { "x-alter-proxy": SECRET })).statusCode).toBe(401);
  });

  it("is off when no secret is set, so local development works", async () => {
    h = await harness([a]);
    const cookie = await signIn(h.app, a);
    expect((await req("/me", { cookie })).statusCode).toBe(200);
  });

  it("keys anonymous rate limits on the forwarded client IP only when the secret matched", async () => {
    h = await harness([a], { proxySecret: SECRET, rateLimits: { chat: tight } });
    const from = (ip: string) => req("/chat", { "x-alter-proxy": SECRET, "x-alter-client-ip": ip, "content-type": "application/json" }, "POST");
    expect((await from("203.0.113.1")).statusCode).toBe(401);
    expect((await from("203.0.113.1")).statusCode).toBe(401);
    expect((await from("203.0.113.1")).statusCode).toBe(429);
    expect((await from("203.0.113.2")).statusCode).toBe(401);
  });

  it("ignores a forwarded client IP without the secret", async () => {
    h = await harness([a], { rateLimits: { chat: tight } });
    const from = (ip: string) => req("/chat", { "x-alter-client-ip": ip, "content-type": "application/json" }, "POST");
    expect((await from("203.0.113.1")).statusCode).toBe(401);
    expect((await from("203.0.113.2")).statusCode).toBe(401);
    expect((await from("203.0.113.3")).statusCode).toBe(429);
  });
});
