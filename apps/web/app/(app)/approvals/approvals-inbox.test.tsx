// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { ApprovalRow } from "@/lib/types";
import type { VaultState } from "@/lib/vault-state";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { ApprovalsInbox } from "./approvals-inbox";

const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet, vault: null as unknown as VaultState, decimals: 6 as number | Error }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
vi.mock("@/lib/vault-state", () => ({ useVaultState: () => w.vault }));
vi.mock("@/lib/rpc", () => ({
  browserClient: () => ({
    getGasPrice: async () => 1_000_000n,
    readContract: async () => {
      if (w.decimals instanceof Error) throw w.decimals;
      return w.decimals;
    },
  }),
}));
const fly = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fly-to-place", () => ({ flyToPlace: fly }));

const SAUCE = "0x0000000000000000000000000000000000120f46";
const VAULT = "0x0000000000000000000000000000000000001b59";
const HASH = "0x" + "ab".repeat(32);
const HASH2 = "0x" + "cd".repeat(32);
const approval: ApprovalRow = {
  id: "a1",
  status: "pending",
  minAmountOut: "9900",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
  intent: { amountIn: 0.005, tokenOut: SAUCE, tokenOutSymbol: "SAUCE", reason: "dip" },
  card: { id: "c1", sentence: "Buy SAUCE when it drops 8% in a day." },
};

function serve(record: () => Response = () => new Response(JSON.stringify({ approval: { ...approval, status: "approved" } }))) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url === "/api/approvals/a1" ? record() : new Response("{}", { status: 404 }))),
  );
}
const posts = () => (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.filter(([u]) => u === "/api/approvals/a1");

const hold = () => screen.getByRole("button", { name: /Hold to approve/ });

beforeEach(() => {
  sessionStorage.clear();
  fly.mockClear();
  w.decimals = 6;
  w.wallet = fakeWallet();
  w.vault = { checked: true, signedIn: true, hasVault: true, view: null, viewError: null, pending: [approval], pendingError: null, refresh: vi.fn(), dropPending: vi.fn() };
  serve();
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.advanced;
  vi.unstubAllGlobals();
});

const mount = () =>
  render(
    <ToastProvider>
      <ApprovalsInbox />
    </ToastProvider>,
  );

describe("ApprovalsInbox", () => {
  it("shows the exact ownerSwap the wallet will send and enables approving once it is built", async () => {
    mount();
    expect(hold().getAttribute("aria-disabled")).toBe("true");
    await screen.findByText("The exact call your wallet sends");
    expect(screen.getAllByText("Buy SAUCE with 0.005 ETH from your vault").length).toBeGreaterThan(0);
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    expect(screen.getByText(/Expires in 2\d min/)).toBeTruthy();
  });

  it("sends the call from the owner wallet, then tells Alter the transaction and leaves for Activity", async () => {
    w.wallet.signCall = vi.fn(async () => HASH);
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 6000 });
    const call = vi.mocked(w.wallet.signCall).mock.calls[0]![0];
    expect(call).toMatchObject({ contractId: VAULT, fn: "ownerSwap", args: [SAUCE, "5000000000000000", "9900"] });
    expect(vi.mocked(w.wallet.signCall).mock.calls[0]![1]).toMatchObject({ vault: VAULT });
    expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({ approved: true, txId: HASH });
    expect(fly.mock.calls[0]![1]).toBe("/activity");
  });

  it("sends a sale as ownerSell with the token amount in its own decimals", async () => {
    const sell: ApprovalRow = { ...approval, minAmountOut: "4000000000000000", intent: { ...approval.intent, side: "sell", tokenAmount: 2.5, amountIn: 0.005 } };
    w.vault = { ...w.vault, pending: [sell] };
    w.wallet.signCall = vi.fn(async () => HASH);
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    await waitFor(() => expect(w.wallet.signCall).toHaveBeenCalled(), { timeout: 6000 });
    expect(vi.mocked(w.wallet.signCall).mock.calls[0]![0]).toMatchObject({ fn: "ownerSell", args: [SAUCE, "2500000", "4000000000000000"] });
  });

  it("uses the api's own call when it sends one", async () => {
    const call = { contractId: VAULT, fn: "ownerSwap" as const, args: [SAUCE, "5000000000000000", "9900"], gas: 500_000, label: "x" };
    w.vault = { ...w.vault, pending: [{ ...approval, call }] };
    w.wallet.signCall = vi.fn(async () => HASH);
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    await waitFor(() => expect(w.wallet.signCall).toHaveBeenCalled(), { timeout: 6000 });
    expect(vi.mocked(w.wallet.signCall).mock.calls[0]![0]).toMatchObject({ fn: "ownerSwap", gas: 500_000 });
  });

  it("refuses a call from the api that is not an owner trade", async () => {
    const call = { contractId: VAULT, fn: "withdraw" as const, args: ["1"], gas: 100_000, label: "x" };
    w.vault = { ...w.vault, pending: [{ ...approval, call }] };
    mount();
    await screen.findByText(/can't show you plainly/);
    expect(hold().getAttribute("aria-disabled")).toBe("true");
  });

  it("shows an expired ask as expired and keeps approving off", async () => {
    w.vault = { ...w.vault, pending: [{ ...approval, expiresAt: new Date(Date.now() - 60_000).toISOString() }] };
    mount();
    await screen.findByText("Expired");
    await screen.findByText("The exact call your wallet sends");
    expect(hold().getAttribute("aria-disabled")).toBe("true");
  });

  it("counts 30 minutes from the ask when the api sends no expiry", async () => {
    w.vault = { ...w.vault, pending: [{ ...approval, expiresAt: undefined, createdAt: new Date(Date.now() - 31 * 60_000).toISOString() }] };
    mount();
    await screen.findByText("Expired");
  });

  it("keeps a transaction Alter could not record and only saves it again", async () => {
    const answers = [
      () => new Response(JSON.stringify({ error: "Alter does not see that transaction yet." }), { status: 409 }),
      () => new Response(JSON.stringify({ approval: { ...approval, status: "approved" } })),
    ];
    serve(() => answers.shift()!());
    w.wallet.signCall = vi.fn(async () => HASH2);
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    const again = await screen.findByRole("button", { name: "Save again" }, { timeout: 6000 });
    expect(screen.getAllByText(/Alter does not see that transaction yet/).length).toBeGreaterThan(0);
    expect(sessionStorage.getItem("alter.approval-signed:a1")).toBe(JSON.stringify(HASH2));
    fireEvent.click(again);
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 6000 });
    expect(w.wallet.signCall).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("alter.approval-signed:a1")).toBeNull();
  });

  it("offers Save again after a reload when a transaction was never recorded", async () => {
    sessionStorage.setItem("alter.approval-signed:a1", JSON.stringify(HASH));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Save again" }));
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 6000 });
    expect(w.wallet.signCall).not.toHaveBeenCalled();
    expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({ approved: true, txId: HASH });
  });

  it("declines with approved:false and no transaction", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    await waitFor(() => expect(fly).toHaveBeenCalled());
    expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({ approved: false });
    expect(w.wallet.signCall).not.toHaveBeenCalled();
  });

  it("says why the inbox didn't load and offers Try again", () => {
    w.vault = { ...w.vault, pending: null, pendingError: "The dashboard server took too long to answer. Try again." };
    mount();
    expect(screen.getByText("Alter couldn't load what waits for your signature.")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading approvals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(w.vault.refresh).toHaveBeenCalled();
  });

  it("says where the ask came from once, and keeps the vault address for Advanced", async () => {
    w.vault = { ...w.vault, view: { perTradeLimit: 0.001 } as VaultState["view"] };
    mount();
    expect(screen.getByText("From your SAUCE card · over your 0.001 ETH limit")).toBeTruthy();
    expect(screen.queryByText(approval.card.sentence)).toBeNull();
    cleanup();
    document.documentElement.dataset.advanced = "on";
    mount();
    expect(screen.getByText("0x0000…1b59")).toBeTruthy();
    await act(async () => {});
  });
});
