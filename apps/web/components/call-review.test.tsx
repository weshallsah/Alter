// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setAdvanced } from "@/lib/advanced";
import { CallItem, CallReview } from "./call-review";
import { CallReview as ChatCallReview } from "@/app/(app)/chat/call-review";

const allow = { contractId: "0.0.7001", fn: "setTokenAllowed" as const, args: ["0x0000000000000000000000000000000000120f46", true], gas: 1_000_000, label: "Allow SAUCE in your vault" };
const deposit = { contractId: "0.0.7001", fn: "deposit" as const, args: [], gas: 100_000, payableHbar: "2", label: "Deposit 2 HBAR" };

afterEach(() => {
  cleanup();
  act(() => setAdvanced(false));
});

describe("CallReview", () => {
  it("shows plain words and folds the exact call away until asked, with no hidden rows in the DOM", () => {
    render(<CallReview calls={[allow, deposit]} payer="0.0.42" />);
    expect(screen.getByText("Allow SAUCE in your vault")).toBeTruthy();
    expect(screen.getByText("Allowed")).toBeTruthy();
    expect(screen.getByText("2 HBAR")).toBeTruthy();
    expect(screen.getAllByText("0.0.42")).toHaveLength(2);
    expect(screen.queryByText("Gas limit")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the exact call" }));
    expect(screen.getAllByText("Gas limit")).toHaveLength(2);
    expect(screen.getByText("setTokenAllowed(0x0000000000000000000000000000000000120f46, true)")).toBeTruthy();
  });

  it("shows the exact call without a toggle in Advanced", () => {
    act(() => setAdvanced(true));
    render(<CallItem call={deposit} />);
    expect(screen.getByText("deposit()")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /exact call/ })).toBeNull();
  });

  it("is the same component the chat uses, and links a signed call", () => {
    render(<ChatCallReview call={allow} index={0} total={2} txId="0.0.42@1700000000.000000001" notes={{ token: "SAUCE" }} />);
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText(/\(SAUCE\)/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "0.0.42@1700000000.000000001" }).getAttribute("href")).toBe("https://hashscan.io/testnet/transaction/0.0.42-1700000000-000000001");
  });
});
