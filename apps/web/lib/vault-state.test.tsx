// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { VaultStateProvider, useVaultState, type VaultState } from "./vault-state";

const w = vi.hoisted(() => ({ current: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));
vi.mock("./wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("VaultStateProvider", () => {
  it("keeps a refresh's answer when the older poll lands after it, and skips ticks while polling", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    w.current = fakeWallet();
    const pending: { url: string; resolve: (b: unknown) => void }[] = [];
    const fetchFn = vi.fn((url: string) => new Promise<Response>((r) => pending.push({ url, resolve: (b) => r(new Response(JSON.stringify(b))) })));
    vi.stubGlobal("fetch", fetchFn);
    const ref = { current: null as unknown as VaultState };
    function Grab() {
      ref.current = useVaultState();
      return null;
    }
    render(
      <VaultStateProvider>
        <Grab />
      </VaultStateProvider>,
    );
    act(() => vi.advanceTimersByTime(15_000));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = ref.current.refresh();
    });
    const answer = (i: number, paused: boolean) => {
      const p = pending[i]!;
      p.resolve(p.url.includes("/wallet") ? { wallet: { paused } } : { approvals: [] });
    };
    await act(async () => {
      answer(2, true);
      answer(3, true);
      await done;
    });
    await act(async () => {
      answer(0, false);
      answer(1, false);
    });
    expect(ref.current.view).toEqual({ paused: true });
  });

  it("reads the vault again when the wallet signs after a Cancel", async () => {
    w.current = { ...fakeWallet(), lateSigns: 0 };
    const fetchFn = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/wallet") ? { wallet: { paused: false } } : { approvals: [] })));
    vi.stubGlobal("fetch", fetchFn);
    const tree = () => (
      <VaultStateProvider>
        <i />
      </VaultStateProvider>
    );
    const view = render(tree());
    await act(async () => {});
    expect(fetchFn).toHaveBeenCalledTimes(2);
    w.current = { ...w.current, lateSigns: 1 };
    await act(async () => view.rerender(tree()));
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("keeps the inbox error instead of loading forever", async () => {
    w.current = fakeWallet();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/approvals") ? new Response(JSON.stringify({ error: "Alter is down." }), { status: 502 }) : new Response(JSON.stringify({ wallet: { paused: false } })),
      ),
    );
    const ref = { current: null as unknown as VaultState };
    function Grab() {
      ref.current = useVaultState();
      return null;
    }
    render(
      <VaultStateProvider>
        <Grab />
      </VaultStateProvider>,
    );
    await act(async () => {});
    expect(ref.current.pending).toBeNull();
    expect(ref.current.pendingError).toBe("Alter is down.");
  });
});
