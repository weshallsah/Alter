import { describe, expect, it } from "vitest";
import { getApiHealth } from "./api";

const respond = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("getApiHealth", () => {
  it("reports healthy when the API says ok", async () => {
    const health = await getApiHealth("http://api", respond(200, { status: "ok", db: "up" }));
    expect(health).toEqual({ healthy: true, db: "up" });
  });

  it("reports unhealthy when the API is degraded", async () => {
    const health = await getApiHealth("http://api", respond(503, { status: "degraded", db: "down" }));
    expect(health.healthy).toBe(false);
  });

  it("reports unhealthy when the API is unreachable", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await getApiHealth("http://api", failing)).toEqual({ healthy: false, reason: "API is unreachable" });
  });
});
