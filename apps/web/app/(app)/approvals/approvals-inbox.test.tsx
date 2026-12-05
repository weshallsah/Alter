// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function serve(body: string, mirror: Record<string, unknown> = {}, record: () => Response = () => new Response(JSON.stringify({ approval: { ...approval, status: "approved" } }))) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/approvals/a1") return record();
      if (url.endsWith("/schedules/0.0.8888")) return new Promise<Response>(() => {});
      if (url.endsWith("/schedules/0.0.9999")) return new Response(JSON.stringify({ transaction_body: body, payer_account_id: "0.0.42", deleted: false, executed_timestamp: null, ...mirror }));
      if (url.endsWith(`/tokens/${SAUCE_ID}`)) return new Response(JSON.stringify({ decimals: "6" }));
      return new Response("{}", { status: 404 });
    }),
  );
}

const hold = () => screen.getByRole("button", { name: /Hold to sign/ });

beforeEach(() => {
  sessionStorage.clear();
  fly.mockClear();
  w.wallet = fakeWallet();
  w.vault = { checked: true, signedIn: true, hasVault: true, view: null, viewError: null, pending: [approval], pendingError: null, refresh: vi.fn(), dropPending: vi.fn() };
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
    expect(w.wallet.signSchedule).toHaveBeenCalledWith("0.0.9999", expect.anything());
    expect(fly.mock.calls[0]![1]).toBe("/activity");
  });

  it("refuses a schedule Hedera already ran", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }), { executed_timestamp: "1700000000.000000001" });
    mount();
    await screen.findByText("Hedera already ran it.");
    expect(hold().getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps a signature Alter could not record and only saves it again", async () => {
    const answers = [
      () => new Response(JSON.stringify({ error: "Hedera does not show that signature yet." }), { status: 409 }),
      () => new Response(JSON.stringify({ approval: { ...approval, status: "approved" } })),
    ];
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }), {}, () => answers.shift()!());
    w.wallet.signSchedule = vi.fn(async () => "0.0.42@2.2");
    mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    fireEvent.keyDown(hold(), { key: " " });
    const again = await screen.findByRole("button", { name: "Save again" }, { timeout: 4000 });
    expect(screen.getAllByText(/Hedera does not show that signature yet/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Hold to sign/ })).toBeNull();
    expect(sessionStorage.getItem("alter.approval-signed:a1")).toBe(JSON.stringify("0.0.42@2.2"));
    fireEvent.click(again);
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 4000 });
    expect(w.wallet.signSchedule).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("alter.approval-signed:a1")).toBeNull();
  });

  it("offers Save again after a reload when a signature was never recorded", async () => {
    sessionStorage.setItem("alter.approval-signed:a1", JSON.stringify("0.0.42@3.3"));
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Save again" }));
    await waitFor(() => expect(fly).toHaveBeenCalled(), { timeout: 4000 });
    expect(w.wallet.signSchedule).not.toHaveBeenCalled();
    const posts = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.filter(([u]) => u === "/api/approvals/a1");
    expect(JSON.parse(String(posts[0]![1]!.body))).toEqual({ approved: true, txId: "0.0.42@3.3" });
  });

  it("drops a check made for another schedule", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    const view = mount();
    await waitFor(() => expect(hold().getAttribute("aria-disabled")).toBe("false"));
    w.vault = { ...w.vault, pending: [{ ...approval, scheduleId: "0.0.8888" }] };
    act(() =>
      view.rerender(
        <ToastProvider>
          <ApprovalsInbox />
        </ToastProvider>,
      ),
    );
    expect(hold().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByLabelText("Reading the schedule from Hedera")).toBeTruthy();
  });

  it("says why the inbox didn't load and offers Try again", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    w.vault = { ...w.vault, pending: null, pendingError: "The dashboard server took too long to answer. Try again." };
    mount();
    expect(screen.getByText("Alter couldn't load what waits for your signature.")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading approvals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(w.vault.refresh).toHaveBeenCalled();
  });

  it("says where the ask came from once, and keeps the schedule ID for Advanced", async () => {
    serve(ownerSwapBody({ token: longZero(SAUCE_ID)! }));
    w.vault = { ...w.vault, view: { perTradeLimit: 0.5 } as VaultState["view"] };
    mount();
    expect(screen.getByText("From your SAUCE card · over your 0.5 HBAR limit")).toBeTruthy();
    expect(screen.queryByText(approval.card.sentence)).toBeNull();
    expect(screen.queryByText("0.0.9999")).toBeNull();
    cleanup();
    document.documentElement.dataset.advanced = "on";
    mount();
    expect(screen.getByRole("link", { name: "0.0.9999" }).getAttribute("href")).toBe(approval.scheduleUrl);
    // Advanced opens the exact call too, so the decoded label shows in the summary and in the call.
    expect((await screen.findAllByText("Buy SAUCE with 5 HBAR from your vault")).length).toBeGreaterThan(0);
  });
});
