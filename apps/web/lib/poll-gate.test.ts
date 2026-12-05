import { afterEach, describe, expect, it, vi } from "vitest";
import { REQUEST_TIMEOUT_MS, api } from "./client";
import { createPollGate } from "./poll-gate";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("poll gate", () => {
  it("drops an older answer that lands after a newer one", () => {
    const g = createPollGate();
    const old = g.start()!;
    const fresh = g.start()!;
    expect(g.finish(fresh)).toBe(true);
    expect(g.finish(old)).toBe(false);
  });

  it("applies answers that land in order", () => {
    const g = createPollGate();
    const a = g.start()!;
    const b = g.start()!;
    expect(g.finish(a)).toBe(true);
    expect(g.finish(b)).toBe(true);
  });

  it("skips a timer tick while a request is out, but not a refresh", () => {
    const g = createPollGate();
    const a = g.start(true)!;
    expect(g.start(true)).toBeNull();
    expect(g.start(false)).not.toBeNull();
    g.finish(a);
  });

  it("ticks again once the request is back", () => {
    const g = createPollGate();
    g.finish(g.start(true)!);
    expect(g.start(true)).not.toBeNull();
  });

  it("drops answers still out after a reset", () => {
    const g = createPollGate();
    const a = g.start()!;
    g.reset();
    expect(g.finish(a)).toBe(false);
    expect(g.start(true)).not.toBeNull();
  });

  it("ticks again after a request that never returns times out", async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      expect(ms).toBe(REQUEST_TIMEOUT_MS);
      return timeout.signal;
    });
    // A server that never answers: only the abort ends the request.
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))),
    );
    const g = createPollGate();
    const ticket = g.start(true)!;
    const answer = api("/wallet").then(
      () => g.finish(ticket),
      (err: Error) => {
        g.finish(ticket);
        return err.message;
      },
    );
    expect(g.start(true)).toBeNull();
    timeout.abort(new DOMException("The operation timed out.", "TimeoutError"));
    expect(await answer).toBe("The dashboard server took too long to answer. Try again.");
    expect(g.start(true)).not.toBeNull();
  });
});
