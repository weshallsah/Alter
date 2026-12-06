import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CDN = "https://d1grbdlekdv9wn.cloudfront.net/icons/tokens";
const LIST = [
  { id: "0.0.2231533", symbol: "HBARX", icon: `${CDN}/0.0.2231533.png` },
  { id: "0.0.5529", symbol: "DAI", icon: `${CDN}/0.0.5529.png` },
];

// The route keeps its index in module state, so each test gets a fresh module.
async function freshGet() {
  vi.resetModules();
  return (await import("./route")).GET;
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GET /tokens/icons", () => {
  it("serves the index built from SaucerSwap's list, and reads the list once", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(LIST)));
    const GET = await freshGet();
    const body = await (await GET()).json();
    expect(body.byId["0.0.2231533"]).toBe(`${CDN}/0.0.2231533.png`);
    expect(body.bySymbol.DAI).toBe(`${CDN}/0.0.5529.png`);
    await GET();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain("saucerswap.finance/tokens");
  });

  it("reads the list again once the cache is stale", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(LIST)));
    const GET = await freshGet();
    await GET();
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    await GET();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("answers an empty index, not an error, when SaucerSwap is down", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const GET = await freshGet();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ byId: {}, bySymbol: {} });
  });

  it("keeps the last good index through an outage, and retries after a minute", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(LIST)));
    const GET = await freshGet();
    await GET();
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 503 }));
    expect((await (await GET()).json()).bySymbol.HBARX).toBe(`${CDN}/0.0.2231533.png`);
    await GET(); // inside the retry minute: no new read
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 61_000);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([])));
    await GET();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("treats a non-list answer as an outage", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "rate limited" })));
    const GET = await freshGet();
    expect(await (await GET()).json()).toEqual({ byId: {}, bySymbol: {} });
  });
});
