import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const params = (path: string[]) => ({ params: Promise.resolve({ path }) });

function captureFetch() {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string> });
    return new Response("{}", { status: 200 });
  });
  return seen;
}

describe("catch-all api proxy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends the proxy secret, the first x-forwarded-for hop and the cookie, never the browser's own proxy header", async () => {
    vi.stubEnv("PROXY_SECRET", "s3cret");
    vi.stubEnv("API_URL", "http://api.internal:3001");
    const seen = captureFetch();
    const req = new Request("https://app.altrego.org/api/me", {
      headers: { cookie: "a=b", "x-forwarded-for": "203.0.113.9, 10.1.1.1", "x-alter-proxy": "forged", "x-alter-client-ip": "1.2.3.4" },
    });
    expect((await GET(req, params(["me"]))).status).toBe(200);
    expect(seen).toEqual([
      { url: "http://api.internal:3001/me", headers: { "x-alter-proxy": "s3cret", "x-alter-client-ip": "203.0.113.9", cookie: "a=b" } },
    ]);
  });

  it("falls back to x-real-ip, and sends no secret when none is set", async () => {
    vi.stubEnv("PROXY_SECRET", "");
    vi.stubEnv("API_URL", "http://api.internal:3001");
    const seen = captureFetch();
    await GET(new Request("https://app.altrego.org/api/me", { headers: { "x-real-ip": "203.0.113.8" } }), params(["me"]));
    await GET(new Request("https://app.altrego.org/api/me"), params(["me"]));
    expect(seen.map((s) => s.headers)).toEqual([{ "x-alter-client-ip": "203.0.113.8" }, {}]);
  });
});
