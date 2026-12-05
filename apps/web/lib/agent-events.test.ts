// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ev } from "@/components/agent-console/fixtures";
import { BACKOFF_MS, BUFFER_CAP, mergeEvents, parseEvent, POLL_FALLBACK_MS, RESUME_MS, STABLE_MS, useAgentStream, type StreamDeps } from "./agent-events";

class FakeES {
  static all: FakeES[] = [];
  listeners = new Map<string, ((e: { data: string }) => void)[]>();
  onerror: ((e: Event) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeES.all.push(this);
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
}

const lock = (id: number) => ev(id, "lock", { acquired: true }, { scope: "global", vault: null });

function setup(pages: Record<string, () => Response | Promise<Response>> = {}) {
  FakeES.all = [];
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    calls.push(url);
    for (const [k, fn] of Object.entries(pages)) if (url.includes(k)) return fn();
    return new Response(JSON.stringify({ events: [], cursor: null }));
  });
  const deps = { fetch: fetch as unknown as typeof globalThis.fetch, EventSource: FakeES as unknown as typeof EventSource } satisfies StreamDeps;
  return { deps, calls, fetch };
}

const flush = () => act(async () => {});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("parseEvent and mergeEvents", () => {
  it("parses a valid SSE line and drops a bad one", () => {
    expect(parseEvent(JSON.stringify(lock(1)))?.id).toBe(1);
    expect(parseEvent("{not json")).toBeNull();
    expect(parseEvent({ ...lock(2), kind: "nope" })).toBeNull();
    expect(parseEvent({ ...lock(3), detail: { acquired: "yes" } })).toBeNull();
  });

  it("dedupes by id, keeps newest first and caps", () => {
    const a = mergeEvents([], [lock(1), lock(3), lock(2)]);
    expect(a.map((e) => e.id)).toEqual([3, 2, 1]);
    expect(mergeEvents(a, [lock(2), lock(3)])).toBe(a);
    const b = mergeEvents(a, [lock(4), lock(4), lock(5)], 4);
    expect(b.map((e) => e.id)).toEqual([5, 4, 3, 2]);
  });
});

describe("useAgentStream", () => {
  it("loads the first page, then streams from its cursor and dedupes", async () => {
    const { deps } = setup({ "limit=200": () => new Response(JSON.stringify({ events: [lock(2), lock(1)], cursor: 2 })) });
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    expect(result.current.loaded).toBe(true);
    expect(FakeES.all[0]!.url).toBe("/api/agent/stream?since=2");
    act(() => FakeES.all[0]!.emit("ready", { cursor: 2 }));
    expect(result.current.state).toBe("live");
    act(() => {
      FakeES.all[0]!.emit("agent_event", lock(3));
      FakeES.all[0]!.emit("agent_event", lock(3));
      FakeES.all[0]!.emit("agent_event", lock(2));
      FakeES.all[0]!.emit("agent_event", "garbage");
    });
    expect(result.current.events.map((e) => e.id)).toEqual([3, 2, 1]);
  });

  it(`keeps at most ${BUFFER_CAP} events`, async () => {
    const { deps } = setup();
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    act(() => {
      for (let i = 1; i <= BUFFER_CAP + 50; i++) FakeES.all[0]!.emit("agent_event", lock(i));
    });
    expect(result.current.events).toHaveLength(BUFFER_CAP);
    expect(result.current.events[0]!.id).toBe(BUFFER_CAP + 50);
    expect(result.current.events.at(-1)!.id).toBe(51);
  });

  it("resumes at once after an open stream ends, then backs off when resuming fails", async () => {
    const { deps } = setup();
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    const first = FakeES.all[0]!;
    act(() => {
      first.emit("ready", { cursor: 0 });
      first.emit("agent_event", lock(7));
    });
    act(() => vi.advanceTimersByTime(STABLE_MS));
    act(() => first.fail());
    expect(first.closed).toBe(true);
    expect(result.current.state).toBe("live");
    act(() => vi.advanceTimersByTime(RESUME_MS));
    expect(FakeES.all[1]!.url).toBe("/api/agent/stream?since=7");
    act(() => FakeES.all[1]!.fail());
    expect(result.current.state).toBe("reconnecting");
    act(() => vi.advanceTimersByTime(BACKOFF_MS[0] - 1));
    expect(FakeES.all).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeES.all[2]!.url).toBe("/api/agent/stream?since=7");
    act(() => FakeES.all[2]!.emit("ready", { cursor: 7 }));
    expect(result.current.state).toBe("live");
  });

  it("treats a stream that ends right after opening as a failure", async () => {
    const { deps } = setup();
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    act(() => {
      FakeES.all[0]!.emit("ready", { cursor: 0 });
      FakeES.all[0]!.fail();
    });
    expect(result.current.state).toBe("reconnecting");
    act(() => vi.advanceTimersByTime(RESUME_MS));
    expect(FakeES.all).toHaveLength(1);
  });

  it("polls with the cursor while the stream keeps failing, and goes back to the stream", async () => {
    const { deps, calls } = setup({ "since=": () => new Response(JSON.stringify({ events: [lock(9)], cursor: 9 })) });
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    act(() => FakeES.all[0]!.fail());
    act(() => vi.advanceTimersByTime(BACKOFF_MS[0]));
    act(() => FakeES.all[1]!.fail());
    await flush();
    expect(calls.some((u) => u.includes("/api/agent/events?since=0"))).toBe(true);
    expect(result.current).toMatchObject({ state: "live", via: "poll" });
    expect(result.current.events[0]!.id).toBe(9);
    await act(async () => vi.advanceTimersByTime(POLL_FALLBACK_MS));
    expect(calls.some((u) => u.includes("since=9"))).toBe(true);
    act(() => vi.advanceTimersByTime(BACKOFF_MS[1]));
    act(() => FakeES.all[2]!.emit("ready", { cursor: 9 }));
    await act(async () => vi.advanceTimersByTime(STABLE_MS));
    expect(result.current.via).toBe("stream");
    const polls = calls.length;
    await act(async () => vi.advanceTimersByTime(POLL_FALLBACK_MS * 3));
    expect(calls.length).toBe(polls);
  });

  it("says offline when the stream and the polls both fail", async () => {
    const { deps } = setup({ "agent/events": () => new Response(JSON.stringify({ error: "The API is not reachable." }), { status: 502 }) });
    const { result } = renderHook(() => useAgentStream({ deps }));
    await flush();
    expect(result.current.error).toBe("The API is not reachable.");
    for (let i = 0; i < 4; i++) {
      act(() => FakeES.all.at(-1)!.fail());
      await act(async () => vi.advanceTimersByTime(POLL_FALLBACK_MS));
    }
    await flush();
    expect(result.current.state).toBe("offline");
  });

  it("closes the stream on unmount", async () => {
    const { deps } = setup();
    const { unmount } = renderHook(() => useAgentStream({ deps }));
    await flush();
    unmount();
    expect(FakeES.all[0]!.closed).toBe(true);
  });
});
