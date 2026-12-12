// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/app/(app)/chat/chat-lib";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { markSeen, onWatchChat, openWatchChat, readSeen, seenKey, SEEN_MAX, unseenAlerts, useWatchAlerts, WATCH_CHAT_EVENT, watchMessage, WATCH_POLL_MS } from "./watch-dock";
import type { AlertView } from "./watch-list";

// Acceptance tests, docs/watch/contract.md §12 (dock), green at stage 9.

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
/** The chat hook, replaced: the dock's Watch calls into it are insertLocal and send(text, { watch }). */
const chat = vi.hoisted(() => ({ insertLocal: vi.fn(), send: vi.fn(), messages: [] as unknown[], streaming: false }));
vi.mock("@/app/(app)/chat/use-chat", () => ({
  useChat: () => ({
    messages: chat.messages,
    streaming: chat.streaming,
    error: null,
    readiness: "ready",
    restored: new Set(),
    send: chat.send,
    stop: vi.fn(),
    retry: vi.fn(),
    reset: vi.fn(),
    updateBlock: vi.fn(),
    clearError: vi.fn(),
    insertLocal: chat.insertLocal,
  }),
}));

const ACCOUNT = "0x000000000000000000000000000000000000002a";
const alert = (n: number, o: Partial<AlertView> = {}): AlertView => ({
  id: `a1b2c3d4-0000-4000-8000-00000000000${n}`,
  tokenId: "0xcac85009c63e8685256cb729fffbba85830047ef",
  tokenSymbol: "tTSLA",
  realTicker: "TSLA",
  direction: "fall",
  confidence: "low",
  trigger: "news",
  text: `tTSLA is likely to fall (low confidence). Alert ${n}. What about you?`,
  counts: null,
  headlines: [],
  move: { side: "sell", pct: 25 },
  status: "pending",
  reason: null,
  fixture: false,
  chatOrderId: null,
  cardId: null,
  createdAt: `2026-12-14T16:0${n}:00.000Z`,
  expiresAt: `2026-12-14T17:0${n}:00.000Z`,
  decidedAt: null,
  ...o,
});
const messageWith = (a: AlertView): ChatMessage => ({ id: "m1", role: "assistant", text: a.text, blocks: [{ type: "watch_alert", id: `watch-${a.id}`, alert: a } as never], sources: {}, status: "done" });

beforeEach(() => {
  api.mockReset();
  chat.insertLocal.mockReset();
  chat.send.mockReset();
  chat.messages = [];
  chat.streaming = false;
  w.wallet = fakeWallet();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("seen ids", () => {
  it("are kept per account, newest last, at most 200; bad JSON reads as none", () => {
    expect(seenKey(ACCOUNT)).toBe(`alter.watch.seen.${ACCOUNT}`);
    expect(readSeen(localStorage, ACCOUNT)).toEqual([]);
    localStorage.setItem(seenKey(ACCOUNT), "not json");
    expect(readSeen(localStorage, ACCOUNT)).toEqual([]);
    const ids = Array.from({ length: SEEN_MAX + 5 }, (_, i) => `id-${i}`);
    const kept = markSeen(localStorage, ACCOUNT, ids);
    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe("id-5");
    expect(kept.at(-1)).toBe(`id-${SEEN_MAX + 4}`);
    expect(readSeen(localStorage, ACCOUNT)).toEqual(kept);
  });
});

describe("unseenAlerts and watchMessage", () => {
  it("pending alerts not seen and not already in a message, oldest first", () => {
    const [a1, a2, a3, a4] = [alert(1), alert(2), alert(3), alert(4, { status: "ignored" })];
    expect(unseenAlerts([a3, a2, a1, a4!], [a2!.id], [messageWith(a3!)])).toEqual([a1]);
  });
  it("the inserted message is the alert's own text with one watch_alert block", () => {
    const a = alert(1);
    expect(watchMessage(a)).toEqual({ role: "assistant", text: a.text, blocks: [{ type: "watch_alert", id: `watch-${a.id}`, alert: a }], sources: {}, status: "done" });
  });
});

describe("useWatchAlerts", () => {
  it("loads on mount and every 15 s; a failed fetch keeps the last list; disabled fetches nothing", async () => {
    vi.useFakeTimers();
    expect(WATCH_POLL_MS).toBe(15_000);
    api.mockResolvedValueOnce({ alerts: [alert(1)] }).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ alerts: [alert(1), alert(2)] });
    const { result } = renderHook(() => useWatchAlerts({ enabled: true, status: "pending" }));
    await act(async () => {});
    expect(api).toHaveBeenNthCalledWith(1, "/watch/alerts?status=pending");
    expect(result.current.alerts?.map((a) => a.id)).toEqual([alert(1).id]);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(result.current.alerts?.map((a) => a.id)).toEqual([alert(1).id]);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(result.current.alerts?.map((a) => a.id)).toEqual([alert(1).id, alert(2).id]);
    cleanup();
    api.mockReset();
    renderHook(() => useWatchAlerts({ enabled: false }));
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(api).not.toHaveBeenCalled();
  });
});

describe("ChatDock", () => {
  async function renderDock() {
    const { ChatDock } = await import("@/app/(app)/chat/chat-dock");
    api.mockImplementation(async (path: string) => (path.startsWith("/watch/alerts") ? { alerts: [alert(1)] } : { cards: [] }));
    render(
      <ChatDock>
        <p>page</p>
      </ChatDock>,
    );
  }

  it("an unseen alert inserts one message and sets the unread dot while the dock is closed", async () => {
    // Uses the helpers above; red with "not implemented" until they exist.
    expect(unseenAlerts([alert(1)], [], [])).toHaveLength(1);
    await renderDock();
    await waitFor(() => expect(chat.insertLocal).toHaveBeenCalledTimes(1));
    expect(chat.insertLocal).toHaveBeenCalledWith(watchMessage(alert(1)));
    expect(await screen.findByRole("button", { name: "Chat with Alter, new reply" })).toBeTruthy();
    expect(readSeen(localStorage, ACCOUNT)).toContain(alert(1).id);
  });

  it("a seen id inserts nothing", async () => {
    markSeen(localStorage, ACCOUNT, [alert(1).id]);
    await renderDock();
    await waitFor(() => expect(api.mock.calls.some((c) => String(c[0]).startsWith("/watch/alerts"))).toBe(true));
    expect(chat.insertLocal).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Chat with Alter" })).toBeTruthy();
  });
});

describe("the free-text hand-off (WatchList { next: 'chat' } → the dock, Watch mode)", () => {
  it("openWatchChat dispatches WATCH_CHAT_EVENT with { alertId, text }; onWatchChat hears it until unsubscribed", () => {
    expect(WATCH_CHAT_EVENT).toBe("alter:watch-chat");
    const heard: unknown[] = [];
    const off = onWatchChat((r) => heard.push(r));
    openWatchChat(alert(1).id, "maybe sell some later");
    off();
    openWatchChat(alert(1).id, "not heard");
    expect(heard).toEqual([{ alertId: alert(1).id, text: "maybe sell some later" }]);
  });

  it("ChatDock opens and sends the text with { watch: { alertId } }", async () => {
    // Uses the helpers above; red with "not implemented" until they exist.
    expect(typeof onWatchChat(() => {})).toBe("function");
    const { ChatDock } = await import("@/app/(app)/chat/chat-dock");
    api.mockImplementation(async (path: string) => (path.startsWith("/watch/alerts") ? { alerts: [] } : { cards: [] }));
    render(
      <ChatDock>
        <p>page</p>
      </ChatDock>,
    );
    const launcher = await screen.findByRole("button", { name: /^Chat with Alter/ });
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    act(() => openWatchChat(alert(1).id, "maybe sell some later"));
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith("maybe sell some later", { watch: { alertId: alert(1).id } }));
    expect(chat.send).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Chat with Alter/ }).getAttribute("aria-expanded")).toBe("true"));
  });
});
