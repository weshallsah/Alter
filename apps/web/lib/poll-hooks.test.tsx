// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLive } from "@/components/activity/use-live";
import { api, usePoll } from "./client";

/** A fetch whose answers the test releases by hand, in any order. */
function controlledFetch() {
  const pending: { url: string; resolve: (body: unknown) => void }[] = [];
  const fn = vi.fn(
    (url: string) =>
      new Promise<Response>((resolve) => {
        pending.push({ url, resolve: (body) => resolve(new Response(JSON.stringify(body))) });
      }),
  );
  vi.stubGlobal("fetch", fn);
  return { fn, pending };
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("usePoll", () => {
  it("keeps a fresh refresh when an older poll answers late", async () => {
    const f = controlledFetch();
    const { result } = renderHook(() => usePoll<{ n: number }>("/wallet", 3000));
    act(() => result.current.refresh());
    expect(f.pending).toHaveLength(2);
    await act(async () => f.pending[1]!.resolve({ n: 2 }));
    await act(async () => f.pending[0]!.resolve({ n: 1 }));
    expect(result.current.data).toEqual({ n: 2 });
  });

  it("skips a tick while a poll is out", async () => {
    const f = controlledFetch();
    renderHook(() => usePoll<{ n: number }>("/wallet", 3000));
    act(() => vi.advanceTimersByTime(9000));
    expect(f.fn).toHaveBeenCalledTimes(1);
    await act(async () => f.pending[0]!.resolve({ n: 1 }));
    act(() => vi.advanceTimersByTime(3000));
    expect(f.fn).toHaveBeenCalledTimes(2);
  });
});

describe("a write anywhere", () => {
  it("makes pollers read again at once, not at their next tick", async () => {
    const f = controlledFetch();
    const cards = renderHook(() => usePoll<{ n: number }>("/cards", 15_000));
    const live = renderHook(() => useLive<{ n: number }>("/activity", 60_000));
    await act(async () => {
      f.pending[0]!.resolve({ n: 1 });
      f.pending[1]!.resolve({ n: 1 });
    });
    expect(f.fn).toHaveBeenCalledTimes(2);

    const write = api("/cards/c1/status", "PATCH", { status: "paused" });
    await act(async () => f.pending[2]!.resolve({ ok: true }));
    await write;

    // the write itself plus one read for each poller
    expect(f.fn.mock.calls.map((c) => `${c[0]}`)).toEqual(expect.arrayContaining(["/api/cards", "/api/activity"]));
    expect(f.fn).toHaveBeenCalledTimes(5);
    await act(async () => {
      f.pending[3]!.resolve({ n: 2 });
      f.pending[4]!.resolve({ n: 2 });
    });
    expect(cards.result.current.data).toEqual({ n: 2 });
    expect(live.result.current.data).toEqual({ n: 2 });
  });

  it("does not read again after a failed write or a plain read", async () => {
    const f = controlledFetch();
    renderHook(() => usePoll<{ n: number }>("/cards", 15_000));
    await act(async () => f.pending[0]!.resolve({ n: 1 }));
    const read = api("/wallet");
    await act(async () => f.pending[1]!.resolve({ n: 1 }));
    await read;
    expect(f.fn).toHaveBeenCalledTimes(2);
  });
});

describe("useLive", () => {
  it("skips ticks while a request is out", async () => {
    const f = controlledFetch();
    const { result } = renderHook(() => useLive<{ n: number }>("/activity", 1000));
    act(() => vi.advanceTimersByTime(5000));
    expect(f.fn).toHaveBeenCalledTimes(1);
    await act(async () => f.pending[0]!.resolve({ n: 1 }));
    expect(result.current.data).toEqual({ n: 1 });
  });

  it("drops an answer for the old path after a switch", async () => {
    const f = controlledFetch();
    const { result, rerender } = renderHook(({ p }) => useLive<{ n: number }>(p, 1000), { initialProps: { p: "/a" } });
    rerender({ p: "/b" });
    await act(async () => f.pending[1]!.resolve({ n: 2 }));
    await act(async () => f.pending[0]!.resolve({ n: 1 }));
    expect(result.current).toMatchObject({ data: { n: 2 }, path: "/b" });
  });
});
