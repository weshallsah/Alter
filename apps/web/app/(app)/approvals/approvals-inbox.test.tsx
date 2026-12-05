// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import { longZero } from "@/lib/schedule-check";
import type { ApprovalRow } from "@/lib/types";
import type { VaultState } from "@/lib/vault-state";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { ownerSwapBody } from "@/test/schedule-fixture";
import { ApprovalsInbox } from "./approvals-inbox";

const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet, vault: null as unknown as VaultState }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
vi.mock("@/lib/vault-state", () => ({ useVaultState: () => w.vault }));
const fly = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fly-to-place", () => ({ flyToPlace: fly }));

const SAUCE_ID = "0.0.1183558";
const approval: ApprovalRow = {
  id: "a1",
  status: "pending",
  scheduleId: "0.0.9999",
  scheduleUrl: "https://hashscan.io/testnet/schedule/0.0.9999",
  minAmountOut: "9900",
  createdAt: new Date().toISOString(),
  intent: { amountIn: 5, tokenOut: SAUCE_ID, tokenOutSymbol: "SAUCE", reason: "dip" },
  card: { id: "c1", sentence: "Buy SAUCE when it drops 8% in a day." },
};

function serve(body: string, mirror: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/approvals/a1") return new Response(JSON.stringify({ approval: { ...approval, status: "approved" } }));
      if (url.endsWith("/schedules/0.0.9999")) return new Response(JSON.stringify({ transaction_body: body, payer_account_id: "0.0.42", deleted: false, executed_timestamp: null, ...mirror }));
      if (url.endsWith(`/tokens/${SAUCE_ID}`)) return new Response(JSON.stringify({ decimals: "6" }));
      return new Response("{}", { status: 404 });
    }),
  );
}

const hold = () => screen.getByRole("button", { name: /Hold to sign/ });

beforeEach(() => {
  w.wallet = fakeWallet();
  w.vault = { checked: true, signedIn: true, hasVault: true, view: null, viewError: null, pending: [approval], refresh: vi.fn(), dropPending: vi.fn() };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () =>
  render(
    <ToastProvider>
      <ApprovalsInbox />
    </ToastProvider>,
  );

describe("ApprovalsInbox schedule check", () => {
  it("shows the decoded ownerSwap and enables signing only once it matches", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    mount();
    expect(hold().getAttribute("aria-disabled")).toBe("true");
    await screen.findByText("Buy SAUCE with 5 HBAR from your vault");
    expect(screen.getByText("5 HBAR")).toBeTruthy();
    expect(screen.getByText("0.0099 SAUCE")).toBeTruthy();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
  });

  it("refuses a schedule that swaps a different amount and keeps signing off", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)!, args: [longZero(SAUCE_ID)!, 900_000_000n, 9900n] }));
    mount();
    await screen.findByText("This request doesn't match what Alter showed you, so it can't be signed.");
    expect(screen.getByText("It spends a different amount.")).toBeTruthy();
    expect(hold().getAttribute("aria-disabled")).toBe("true");
  });

  it("signs a matching schedule and sends the item to Activity", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    w.wallet.signSchedule = vi.fn(async () => "0.0.42@1.1");
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 4000 });
    expect(w.wallet.signSchedule).toHaveBeenCalledWith("0.0.9999");
    expect(fly.mock.calls[0]![1]).toBe("/activity");
  });

  it("refuses a schedule Hedera already ran", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }), { executed_timestamp: "1700000000.000000001" });
    mount();
    await screen.findByText("Hedera already ran it.");
    expect(hold().getAttribute("aria-disabled")).toBe("true");
  });
});
