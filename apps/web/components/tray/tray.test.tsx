// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { Tray, WALLET_PATIENCE_MS } from "./tray";
import type { TrayHandle } from "./use-tray";

const w = vi.hoisted(() => ({ current: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));

const tray: TrayHandle = { id: "t", open: true, opened: true, show: () => {}, close: vi.fn(), triggerRef: { current: null } };
const steps = [{ key: "s", title: "Confirm in your wallet", content: <p>Signing 1 of 1.</p>, primary: { label: "Signing", disabled: true } }];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Tray while the wallet is signing", () => {
  it("stays locked, then after 90 s lets go and offers Cancel", () => {
    const cancelSigning = vi.fn();
    w.current = fakeWallet({ status: "signing", cancelSigning });
    render(<Tray tray={tray} steps={steps} step={0} />);
    act(() => vi.advanceTimersByTime(10));
    const close = () => screen.getByLabelText("Close", { selector: "button" });
    expect(close().getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("Your wallet hasn't answered. Check it, or cancel.")).toBeNull();

    act(() => vi.advanceTimersByTime(WALLET_PATIENCE_MS));
    expect(screen.getByText("Your wallet hasn't answered. Check it, or cancel.")).toBeTruthy();
    expect(close().getAttribute("aria-hidden")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelSigning).toHaveBeenCalledTimes(1);
  });

  it("drops the notice once the wallet answers", () => {
    w.current = fakeWallet({ status: "signing" });
    const { rerender } = render(<Tray tray={tray} steps={steps} step={0} />);
    act(() => vi.advanceTimersByTime(WALLET_PATIENCE_MS + 10));
    expect(screen.getByText(/hasn't answered/)).toBeTruthy();
    w.current = fakeWallet({ status: "ready" });
    rerender(<Tray tray={tray} steps={steps} step={0} />);
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
  });
});
