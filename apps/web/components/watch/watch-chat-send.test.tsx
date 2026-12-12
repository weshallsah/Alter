// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChat } from "@/app/(app)/chat/use-chat";

// Acceptance tests, docs/watch/contract.md §8 (use-chat `send(text, { watch })`) and §12, green at stage 9.
// The free-text fallback reaches the api's Watch mode (§7) only if POST /api/chat carries `watch: { alertId }`.

const ACCOUNT = "0x000000000000000000000000000000000000002a";
const ALERT = "a1b2c3d4-0000-4000-8000-000000000001";
type Send = (text: string, opts?: { watch?: { alertId: string } }) => Promise<void>;

let posts: { messages: { role: string; text?: string; content?: unknown }[]; watch?: unknown }[] = [];
beforeEach(() => {
  posts = [];
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== "POST") return { ok: true, status: 200, json: async () => ({ ready: true }) };
      posts.push(JSON.parse(String(init.body)));
      // The answer itself does not matter here: a plain 500 ends the send.
      return { ok: false, status: 500, headers: new Headers({ "content-type": "application/json" }), body: null, json: async () => ({ error: "test" }) };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The POST body's watch key; red with "not implemented" while send drops its options. */
function watchOf(i: number): unknown {
  const body = posts[i]!;
  if (!("watch" in body)) throw new Error("not implemented: useChat send(text, { watch }) puts watch in the POST /api/chat body (contract §8, stage 9)");
  return body.watch;
}

describe("useChat send(text, { watch })", () => {
  it("posts /api/chat with watch: { alertId } next to the messages; a plain send has no watch key", async () => {
    const { result } = renderHook(() => useChat(ACCOUNT));
    await waitFor(() => expect(result.current.readiness).toBe("ready"));
    await act(async () => {
      await (result.current.send as Send)("maybe sell some later", { watch: { alertId: ALERT } });
    });
    expect(posts).toHaveLength(1);
    expect(watchOf(0)).toEqual({ alertId: ALERT });
    expect(JSON.stringify(posts[0]!.messages.at(-1))).toContain("maybe sell some later");
    await act(async () => {
      await result.current.send("what is my cap?");
    });
    expect(posts).toHaveLength(2);
    expect("watch" in posts[1]!).toBe(false);
  });

  it("retry after a failed Watch-mode send asks again in Watch mode", async () => {
    const { result } = renderHook(() => useChat(ACCOUNT));
    await waitFor(() => expect(result.current.readiness).toBe("ready"));
    await act(async () => {
      await (result.current.send as Send)("maybe sell some later", { watch: { alertId: ALERT } });
    });
    expect(watchOf(0)).toEqual({ alertId: ALERT });
    await act(async () => {
      result.current.retry();
    });
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(watchOf(1)).toEqual({ alertId: ALERT });
  });
});
