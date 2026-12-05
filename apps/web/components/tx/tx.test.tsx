// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAdvanced } from "@/lib/advanced";
import { parseGasPrice, parseUsdRate, usdText } from "@/lib/usd";
import { claimFirst } from "./first-time";
import { initialTx, txReducer } from "./machine";
import { feeHbar, summarize } from "./summary";
import { TxReview } from "./views";

const swap = { contractId: "0.0.7001", fn: "ownerSwap", args: ["0x00000000000000000000000000000000001200ab", "500000000", "9900"], gas: 1_000_000, label: "Buy SAUCE with 5 HBAR from your vault" };
const deposit = { contractId: "0.0.7001", fn: "deposit", args: [], gas: 100_000, payableHbar: "2", label: "Deposit 2 HBAR" };

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 }))));
afterEach(() => {
  cleanup();
  act(() => setAdvanced(false));
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("usd", () => {
  it("reads USD per HBAR from the mirror's cents per HBAR", () => {
    expect(parseUsdRate({ current_rate: { cent_equivalent: 127439, hbar_equivalent: 30000 } })).toBeCloseTo(0.04248, 5);
    expect(parseUsdRate({})).toBeNull();
    expect(parseGasPrice({ fees: [{ gas: 200, transaction_type: "ContractCall" }] })).toBe(200);
    expect(usdText(12.084)).toBe("$12.08");
    expect(usdText(0.00849)).toBe("$0.0085");
  });
});

describe("summarize", () => {
  it("says what you spend and get at least, and totals the gas", () => {
    const s = summarize([swap], { minOut: "0.0099 SAUCE" });
    expect(s.spend).toEqual({ hbar: 5, from: "From your vault" });
    expect(s.get).toEqual({ text: "0.0099 SAUCE", atLeast: true });
    expect(s.gas).toBe(1_000_000);
    expect(summarize([deposit]).get?.text).toBe("2 HBAR in your vault");
    expect(feeHbar(100_000, 200)).toBeCloseTo(0.2);
  });

  it("lists a move between two vaults step by step, without counting it as spent and received", () => {
    const out = { ...swap, contractId: "0.0.1", fn: "withdraw", args: ["300000000"], gas: 100_000, label: "Take 3 HBAR out of your old vault" };
    const into = { ...deposit, contractId: "0.0.2", payableHbar: "3", label: "Put 3 HBAR into your new vault" };
    const s = summarize([out, into]);
    expect(s).toMatchObject({ spend: null, get: null, changes: ["Take 3 HBAR out of your old vault", "Put 3 HBAR into your new vault"], gas: 200_000 });
  });

  it("says what a sale sells from the vault and the least HBAR it brings", () => {
    const sale = { ...swap, fn: "ownerSell", args: [swap.args[0], "500000000", "390000000"] };
    const s = summarize([sale], { sold: "5 SAUCE" });
    expect(s.spend).toBeNull();
    expect(s.sell).toEqual({ text: "5 SAUCE" });
    expect(s.get).toEqual({ text: "3.9 HBAR", hbar: 3.9, atLeast: true });
  });
});

describe("txReducer", () => {
  it("keeps signed IDs through a failure, so a retry signs only the rest", () => {
    let s = txReducer(initialTx, { type: "sign", step: 1, total: 2 });
    expect(s.phase).toBe("waiting");
    s = txReducer(s, { type: "signed", txId: "0.0.42@1.1" });
    expect(s.phase).toBe("sending");
    s = txReducer(s, { type: "fail", error: "You declined in your wallet.", txId: null });
    expect(s).toMatchObject({ phase: "error", txIds: ["0.0.42@1.1"], error: "You declined in your wallet." });
    s = txReducer(s, { type: "review" });
    expect(s).toMatchObject({ phase: "review", txIds: ["0.0.42@1.1"], error: null });
  });
});

describe("claimFirst", () => {
  it("is true once per account and moment", () => {
    expect(claimFirst("0.0.42", "card")).toBe(true);
    expect(claimFirst("0.0.42", "card")).toBe(false);
    expect(claimFirst("0.0.43", "card")).toBe(true);
    expect(claimFirst("0.0.42", "vault")).toBe(true);
    expect(claimFirst(null, "trade")).toBe(false);
  });
});

describe("TxReview", () => {
  it("keeps the exact call behind Details, and opens it by itself in Advanced", () => {
    render(<TxReview calls={[deposit]} payer="0.0.42" />);
    expect(screen.getByText("You spend")).toBeTruthy();
    expect(screen.getByText("2 HBAR in your vault")).toBeTruthy();
    expect(screen.queryByText("deposit()")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("deposit()")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the exact call" })).toBeNull();
    cleanup();
    act(() => setAdvanced(true));
    render(<TxReview calls={[deposit]} payer="0.0.42" />);
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
    expect(screen.getByText("deposit()")).toBeTruthy();
  });
});
