// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { bloomClass, CONTENT_DELAY_S, Tray, TrayTrigger, WALLET_PATIENCE_MS } from "./tray";
import { useTray, type TrayHandle } from "./use-tray";

const w = vi.hoisted(() => ({ current: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.current }));

const tray: TrayHandle = { id: "t", open: true, opened: true, show: () => {}, close: vi.fn(), triggerRef: { current: null }, surfaceRef: { current: null } };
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

describe("Tray bloom", () => {
  it("takes the trigger's resting colour, and none for a transparent trigger", () => {
    expect(bloomClass("bg-accent group-hover:bg-accent-hi")).toBe("bg-accent");
    expect(bloomClass("bg-chip group-hover:bg-chip-hi")).toBe("bg-chip");
    expect(bloomClass("bg-transparent group-hover:bg-field")).toBeNull();
    expect(bloomClass(null)).toBeNull();
  });

  it("waits for most of the surface's travel before showing the content", () => {
    expect(CONTENT_DELAY_S).toBeGreaterThanOrEqual(0.16);
  });

  function Opened({ surface }: { surface?: string }) {
    const t = useTray();
    return (
      <>
        <TrayTrigger tray={t} surfaceClassName={surface}>
          Open
        </TrayTrigger>
        <Tray tray={t} steps={steps} step={0} />
      </>
    );
  }

  it("blooms from a chip trigger in chip, not coral", () => {
    w.current = fakeWallet();
    render(<Opened surface="bg-chip group-hover:bg-chip-hi" />);
    act(() => vi.advanceTimersByTime(10));
    fireEvent.click(screen.getByText("Open"));
    expect(screen.getByTestId("tray-bloom").className).toContain("bg-chip");
    expect(screen.getByTestId("tray-bloom").className).not.toContain("bg-accent");
    // Room below the clipped body for a focused field's outline.
    expect(screen.getByText("Signing 1 of 1.").closest(".pb-1")).toBeTruthy();
  });

  it("blooms from nothing for a transparent trigger", () => {
    w.current = fakeWallet();
    render(<Opened surface="bg-transparent" />);
    act(() => vi.advanceTimersByTime(10));
    fireEvent.click(screen.getByText("Open"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByTestId("tray-bloom")).toBeNull();
  });
});
