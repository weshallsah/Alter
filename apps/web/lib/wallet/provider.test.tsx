// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { ToastProvider } from "@/components/toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletBackend } from "./backend";

const backend = vi.hoisted(() => ({ execute: vi.fn(), restore: vi.fn(async () => "0x000000000000000000000000000000000000002a") }));
vi.mock("./config", async (orig) => ({ ...(await orig<object>()), walletConfigured: true }));
vi.mock("./walletconnect", () => ({ createWalletConnectBackend: async () => backend as unknown as WalletBackend }));

import { CANCELLED, WalletProvider, useWallet, type Wallet } from "./provider";

const me = { accountId: "0x000000000000000000000000000000000000002a", evmAddress: "0x00000000000000000000000000000000000000aa", vault: { contractId: "0x0000000000000000000000000000000000001b59", address: "0x1234567890abcdef1234567890abcdef12345678", ownerAccountId: "0x000000000000000000000000000000000000002a", ownerEvm: "0x00000000000000000000000000000000000000aa", deployTx: "0x", url: "" } };
const pause = { contractId: "0x0000000000000000000000000000000000001b59", fn: "setPaused" as const, args: [true], gas: 100_000, label: "Pause" };

async function mount(): Promise<{ current: Wallet }> {
  const ref = { current: null as unknown as Wallet };
  function Grab() {
    ref.current = useWallet();
    return null;
  }
  await act(async () => {
    render(
      <ToastProvider>
        <WalletProvider>
          <Grab />
        </WalletProvider>
      </ToastProvider>,
    );
  });
  return ref;
}

beforeEach(() => {
  backend.execute.mockReset().mockResolvedValue("0x000000000000002a000000000000000100000000000000010000000000000000");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(me))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WalletProvider.signCall", () => {
  it("signs a call on the signed-in vault", async () => {
    const w = await mount();
    await act(async () => expect(await w.current.signCall(pause)).toBe("0x000000000000002a000000000000000100000000000000010000000000000000"));
    expect(backend.execute).toHaveBeenCalledTimes(1);
  });

  it("never hands a call on another contract to the wallet", async () => {
    const w = await mount();
    await act(async () => {
      await expect(w.current.signCall({ ...pause, contractId: "0x000000000000000000000000000000000000029a" })).rejects.toThrow(/not your vault/);
    });
    expect(backend.execute).not.toHaveBeenCalled();
  });

  it("checks against a vault passed in, for one deployed a moment ago", async () => {
    const w = await mount();
    const fresh = { ...pause, contractId: "0x0000000000000000000000000000000000001f40" };
    await act(async () => {
      await expect(w.current.signCall(fresh)).rejects.toThrow(/not your vault/);
      expect(await w.current.signCall(fresh, { vault: "0x0000000000000000000000000000000000001f40" })).toBe("0x000000000000002a000000000000000100000000000000010000000000000000");
    });
  });

  it("Cancel rejects a signature the wallet never answers and resets the status", async () => {
    backend.execute.mockReturnValue(new Promise(() => {}));
    const w = await mount();
    let settled!: Promise<unknown>;
    await act(async () => {
      settled = w.current.signCall(pause).catch((e: Error) => e);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(w.current.status).toBe("signing");
    await act(async () => {
      w.current.cancelSigning();
      expect(((await settled) as Error).message).toBe(CANCELLED);
    });
    expect(w.current.status).toBe("ready");
  });

  async function cancelThenSign(opts?: { onLate: (txId: string) => void }) {
    let answer!: (txId: string) => void;
    backend.execute.mockReturnValue(new Promise((r) => (answer = r)));
    const w = await mount();
    let settled!: Promise<unknown>;
    await act(async () => {
      settled = w.current.signCall(pause, opts).catch((e: Error) => e);
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      w.current.cancelSigning();
      expect(((await settled) as Error).message).toBe(CANCELLED);
    });
    await act(async () => {
      answer("0x000000000000002a000000000000000900000000000000090000000000000000");
      await new Promise((r) => setTimeout(r, 0));
    });
    return w;
  }

  it("runs the operation's commit when the wallet signs after Cancel", async () => {
    const onLate = vi.fn();
    const w = await cancelThenSign({ onLate });
    expect(onLate).toHaveBeenCalledWith("0x000000000000002a000000000000000900000000000000090000000000000000");
    await screen.findByText("Your wallet signed after all.");
    expect(screen.getByRole("link", { name: "View" }).getAttribute("href")).toBe("https://sepolia.basescan.org/tx/0x000000000000002a000000000000000900000000000000090000000000000000");
    expect(w.current.lateSigns).toBe(0);
  });

  it("refreshes the vault when nothing was registered for a late signature", async () => {
    const w = await cancelThenSign();
    await screen.findByText("Your wallet signed after all.");
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => url === "/api/wallet/refresh" && init?.method === "POST")).toBe(true);
    expect(w.current.lateSigns).toBe(1);
  });

  it("stays quiet when the wallet answers before any Cancel", async () => {
    const onLate = vi.fn();
    const w = await mount();
    await act(async () => expect(await w.current.signCall(pause, { onLate })).toBe("0x000000000000002a000000000000000100000000000000010000000000000000"));
    expect(onLate).not.toHaveBeenCalled();
    expect(screen.queryByText("Your wallet signed after all.")).toBeNull();
    expect(w.current.lateSigns).toBe(0);
  });
});
