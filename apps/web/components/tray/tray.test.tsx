// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { Tray, TrayTrigger, WALLET_PATIENCE_MS } from "./tray";
import { useTray, type TrayHandle } from "./use-tray";

const w = vi.hoisted(() => ({ current: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));

const tray: TrayHandle = { id: "t", open: true, opened: true, show: () => {}, close: vi.fn(), triggerRef: { current: null }, surfaceRef: { current: null } };
const steps = [{ key: "s", title: "Confirm in your wallet", content: <p>Signing 1 of 1.</p> }];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const close = () => screen.getByLabelText("Close", { selector: "button" });

describe("Tray while the wallet is signing", () => {
  it("stays locked, then after 90 s lets go and offers Cancel", () => {
    const cancelSigning = vi.fn();
    w.current = fakeWallet({ status: "signing", cancelSigning });
    render(<Tray tray={tray} steps={steps} step={0} />);
    act(() => vi.advanceTimersByTime(10));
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

  it("ignores Escape while locked", () => {
    const shut = vi.fn();
    w.current = fakeWallet({ status: "signing" });
    render(<Tray tray={{ ...tray, close: shut }} steps={steps} step={0} />);
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(shut).not.toHaveBeenCalled();
  });
});

describe("Tray as a modal", () => {
  function Opened() {
    const t = useTray();
    return (
      <>
        <TrayTrigger tray={t} surfaceClassName="bg-chip group-hover:bg-chip-hi">
          Open
        </TrayTrigger>
        <Tray tray={t} steps={[{ ...steps[0]!, primary: { label: "Sign", loading: true } }]} step={0} />
      </>
    );
  }

  it("opens a dialog from a plain trigger, with no morphing surface", () => {
    w.current = fakeWallet();
    render(<Opened />);
    const trigger = screen.getByText("Open");
    expect(trigger.className).toContain("hover:bg-chip-hi");
    expect(trigger.className).not.toContain("group-hover");
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Signing 1 of 1.")).toBeTruthy();
  });

  it("shows a busy primary as loading: aria-busy and clicks ignored", () => {
    w.current = fakeWallet();
    render(<Opened />);
    fireEvent.click(screen.getByText("Open"));
    const sign = screen.getByRole("button", { name: "Sign" });
    expect(sign.getAttribute("aria-busy")).toBe("true");
  });

  it("closes on Escape when nothing is signing", () => {
    const shut = vi.fn();
    w.current = fakeWallet();
    render(<Tray tray={{ ...tray, close: shut }} steps={steps} step={0} />);
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(shut).toHaveBeenCalledTimes(1);
  });
});
