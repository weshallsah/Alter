// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAdvanced } from "@/lib/advanced";
import { usdText } from "@/lib/usd";
import { claimFirst } from "./first-time";
import { initialTx, txReducer } from "./machine";
import { feeEth, summarize } from "./summary";
import { TxReview } from "./views";

const VAULT = "0x0000000000000000000000000000000000007001";
const VAULT_2 = "0x0000000000000000000000000000000000007002";
const ME = "0x0000000000000000000000000000000000000042";
const swap = { contractId: VAULT, fn: "ownerSwap", args: ["0x00000000000000000000000000000000001200ab", "5000000000000000", "9900"], gas: 500_000, label: "Buy SAUCE with 0.005 ETH from your vault" };
const deposit = { contractId: VAULT, fn: "deposit", args: [], gas: 100_000, payableEth: "0.002", label: "Deposit 0.002 ETH" };

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 }))));
afterEach(() => {
  cleanup();
  act(() => setAdvanced(false));
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("usd", () => {
  it("formats small USD amounts to two significant figures", () => {
    expect(usdText(12.084)).toBe("$12.08");
    expect(usdText(0.00849)).toBe("$0.0085");
  });
});

describe("summarize", () => {
  it("says what you spend and get at least, and totals the gas", () => {
    const s = summarize([swap], { minOut: "0.0099 SAUCE" });
    expect(s.spend).toEqual({ eth: 0.005, from: "From your vault" });
    expect(s.get).toEqual({ text: "0.0099 SAUCE", atLeast: true });
    expect(s.gas).toBe(500_000);
    expect(summarize([deposit]).get?.text).toBe("0.002 ETH in your vault");
    // 100,000 gas at 0.01 gwei (10,000,000 wei) is 0.000001 ETH.
    expect(feeEth(100_000, 10_000_000n)).toBeCloseTo(0.000001, 9);
  });

  it("lists a move between two vaults step by step, without counting it as spent and received", () => {
    const out = { ...swap, contractId: VAULT, fn: "withdraw", args: ["3000000000000000"], gas: 100_000, label: "Take 0.003 ETH out of your old vault" };
    const into = { ...deposit, contractId: VAULT_2, payableEth: "0.003", label: "Put 0.003 ETH into your new vault" };
    const s = summarize([out, into]);
    expect(s).toMatchObject({ spend: null, get: null, changes: ["Take 0.003 ETH out of your old vault", "Put 0.003 ETH into your new vault"], gas: 200_000 });
  });

  it("says what a sale sells from the vault and the least ETH it brings", () => {
    const sale = { ...swap, fn: "ownerSell", args: [swap.args[0], "500000000", "3900000000000000"] };
    const s = summarize([sale], { sold: "5 SAUCE" });
    expect(s.spend).toBeNull();
    expect(s.sell).toEqual({ text: "5 SAUCE" });
    expect(s.get).toEqual({ text: "0.0039 ETH", eth: 0.0039, atLeast: true });
  });
});

describe("txReducer", () => {
  it("keeps signed IDs through a failure, so a retry signs only the rest", () => {
    let s = txReducer(initialTx, { type: "sign", step: 1, total: 2 });
    expect(s.phase).toBe("waiting");
    s = txReducer(s, { type: "signed", txId: "0xabc1" });
    expect(s.phase).toBe("sending");
    s = txReducer(s, { type: "fail", error: "You declined in your wallet.", txId: null });
    expect(s).toMatchObject({ phase: "error", txIds: ["0xabc1"], error: "You declined in your wallet." });
    s = txReducer(s, { type: "review" });
    expect(s).toMatchObject({ phase: "review", txIds: ["0xabc1"], error: null });
  });
});

describe("claimFirst", () => {
  it("is true once per account and moment", () => {
    expect(claimFirst(ME, "card")).toBe(true);
    expect(claimFirst(ME, "card")).toBe(false);
    expect(claimFirst("0x0000000000000000000000000000000000000043", "card")).toBe(true);
    expect(claimFirst(ME, "vault")).toBe(true);
    expect(claimFirst(null, "trade")).toBe(false);
  });
});

describe("TxReview", () => {
  it("keeps the exact call behind Details, and opens it by itself in Advanced", () => {
    render(<TxReview calls={[deposit]} payer={ME} />);
    expect(screen.getByText("You spend")).toBeTruthy();
    expect(screen.getByText("0.002 ETH in your vault")).toBeTruthy();
    expect(screen.queryByText("deposit()")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("deposit()")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the exact call" })).toBeNull();
    cleanup();
    act(() => setAdvanced(true));
    render(<TxReview calls={[deposit]} payer={ME} />);
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
    expect(screen.getByText("deposit()")).toBeTruthy();
  });
});
