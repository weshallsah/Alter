// @vitest-environment jsdom
// Acceptance tests, docs/exits/contract.md §9 stage 7 (exit-plan-card): §6 ExitPlanCard, ArmTray on /exits, ExitEditTray.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { Wallet } from "@/lib/wallet";
import { ALLOW_CALL, BASIS_NOTE, EXIT_TOKEN, exitPlanFixture, PAST_NOTE, SHARE_NOTE } from "@/test/exit-plan-fixture";
import { fakeWallet } from "@/test/fake-wallet";
import { ExitPlanCard, type ExitDone } from "./exit-plan-card";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

const ARM_PATH = `/exits/${EXIT_TOKEN}/arm`;
let onDone: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api.mockReset();
  onDone = vi.fn();
  w.wallet = fakeWallet({ signCall: vi.fn(async () => "0xallow") as unknown as Wallet["signCall"] });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ byId: {}, bySymbol: {} }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(plan = exitPlanFixture(), done?: ExitDone) {
  return render(
    <ToastProvider>
      <ExitPlanCard plan={plan as never} done={done} onDone={onDone as never} pending={null} onPending={() => {}} />
    </ToastProvider>,
  );
}
/** The open tray's primary arm button. */
async function armInTray() {
  const tray = await screen.findByRole("dialog");
  const button = await within(tray).findByRole("button", { name: /^(Arm|Sell now and arm)/ });
  fireEvent.click(button);
  return tray;
}
const routes = (r: Record<string, unknown>) =>
  api.mockImplementation(async (path: string) => {
    if (path === "/wallet") return { wallet: { perTradeLimit: 2, dailyCap: 10 } };
    if (path in r) {
      const v = r[path];
      if (v instanceof Error) throw v;
      return v;
    }
    return {};
  });
const part = (id: string, status: "armed" | "pending_allow", calls: unknown[] = []) => ({ card: { id, status }, calls });

describe("ExitPlanCard", () => {
  it("Arm both with pending_allow: 1 signCall, then 2 confirms", async () => {
    routes({
      [ARM_PATH]: { parts: [part("c1", "pending_allow", [ALLOW_CALL]), part("c2", "pending_allow")] },
      "/cards/c1/confirm": { card: { id: "c1", status: "armed" } },
      "/cards/c2/confirm": { card: { id: "c2", status: "armed" } },
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Arm both" }));
    expect(await screen.findByText("Arm your exit plan")).toBeTruthy();
    expect(screen.getByText(/Alter worked these lines out from what you paid and tAAPL's typical move\. They are not a forecast, and every sale passes your Charter\./)).toBeTruthy();
    const tray = await armInTray();
    await waitFor(() => expect(api).toHaveBeenCalledWith(ARM_PATH, "POST", { legs: ["stop_loss", "take_profit"] }));
    fireEvent.click(await within(tray).findByRole("button", { name: "Sign" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/cards/c2/confirm", "POST", expect.anything()));
    expect(w.wallet.signCall).toHaveBeenCalledTimes(1);
    expect(w.wallet.signCall).toHaveBeenCalledWith(ALLOW_CALL, expect.anything());
    expect(api).toHaveBeenCalledWith("/cards/c1/confirm", "POST", expect.anything());
    // One POST makes both cards.
    expect(api.mock.calls.filter(([p]) => p === ARM_PATH)).toHaveLength(1);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(EXIT_TOKEN, "armed", ["c1", "c2"]));
  });

  it("arm one leg only", async () => {
    routes({ [ARM_PATH]: { parts: [part("c1", "armed")] } });
    show();
    expect(screen.getByRole("button", { name: "Arm stop loss only" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Arm take profit only" }));
    expect(await screen.findByText("Arm take profit")).toBeTruthy();
    await armInTray();
    await waitFor(() => expect(api).toHaveBeenCalledWith(ARM_PATH, "POST", { legs: ["take_profit"] }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(EXIT_TOKEN, "armed", ["c1"]));
    expect(w.wallet.signCall).not.toHaveBeenCalled();
  });

  it("one leg left: its button is the primary, and there is no Arm both", () => {
    show(exitPlanFixture({ legs: ["stop_loss"] }));
    expect(screen.queryByRole("button", { name: "Arm both" })).toBeNull();
    expect(screen.getByRole("button", { name: "Arm stop loss only" })).toBeTruthy();
  });

  it("confirm state for a pastLine leg sends confirmSellNow", async () => {
    routes({ [ARM_PATH]: { parts: [part("c1", "armed")] } });
    show(exitPlanFixture({ pastLine: true }));
    fireEvent.click(screen.getByRole("button", { name: "Arm stop loss only" }));
    const card = screen.getByTestId("exit-plan");
    expect(within(card).getAllByText(PAST_NOTE).length).toBeGreaterThan(0);
    expect(within(card).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Sell now and arm" }));
    await armInTray();
    await waitFor(() => expect(api).toHaveBeenCalledWith(ARM_PATH, "POST", { legs: ["stop_loss"], confirmSellNow: true }));
  });

  it("a confirm 409 with pastLine shows its error and Sell now and arm resends the confirm with confirmSellNow, no second signature", async () => {
    const msg = "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once. Tap Sell now and arm to go ahead.";
    const confirms: unknown[] = [];
    api.mockImplementation(async (path: string, _method?: string, body?: unknown) => {
      if (path === "/wallet") return { wallet: { perTradeLimit: 2, dailyCap: 10 } };
      if (path === ARM_PATH) return { parts: [part("c1", "pending_allow", [ALLOW_CALL])] };
      if (path === "/cards/c1/confirm") {
        confirms.push(body);
        // The price crossed the stop line while the owner was signing.
        if (confirms.length === 1) throw Object.assign(new Error(msg), { status: 409, body: { error: msg, pastLine: "stop_loss" } });
        return { card: { id: "c1", status: "armed" } };
      }
      return {};
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Arm stop loss only" }));
    const tray = await armInTray();
    fireEvent.click(await within(tray).findByRole("button", { name: "Sign" }));
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Sell now and arm" }));
    await waitFor(() => expect(confirms).toHaveLength(2));
    expect(confirms[1]).toMatchObject({ confirmSellNow: true });
    expect((confirms[1] as { txIds?: unknown }).txIds).toEqual((confirms[0] as { txIds?: unknown }).txIds);
    expect(w.wallet.signCall).toHaveBeenCalledTimes(1);
    expect(api.mock.calls.filter(([p]) => p === ARM_PATH)).toHaveLength(1);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(EXIT_TOKEN, "armed", ["c1"]));
  });

  it("Cancel in the confirm state goes back and sends nothing", () => {
    show(exitPlanFixture({ pastLine: true }));
    fireEvent.click(screen.getByRole("button", { name: "Arm both" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Arm both" })).toBeTruthy();
    expect(api.mock.calls.filter(([p]) => p === ARM_PATH)).toEqual([]);
  });

  it("Dismiss line", async () => {
    routes({ [`/exits/${EXIT_TOKEN}/dismiss`]: { dismissed: { tokenId: EXIT_TOKEN, lastBuy: { block: "1", logIndex: 0 } } } });
    const { rerender } = show();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/exits/${EXIT_TOKEN}/dismiss`, "POST"));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(EXIT_TOKEN, "dismissed"));
    rerender(
      <ToastProvider>
        <ExitPlanCard plan={exitPlanFixture() as never} done="dismissed" onDone={onDone as never} pending={null} onPending={() => {}} />
      </ToastProvider>,
    );
    expect(screen.getByText("Hidden until you buy tAAPL again. Nothing was traded.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Arm both" })).toBeNull();
  });

  it("armed line", () => {
    show(exitPlanFixture(), "armed");
    expect(screen.getByText("Armed. Alter sells 25% of your tAAPL when it crosses a line, once per crossing.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Arm both" })).toBeNull();
  });

  it("pending: still needs the signature, with the Sign to finish pill", () => {
    render(
      <ToastProvider>
        <ExitPlanCard plan={exitPlanFixture() as never} onDone={onDone as never} pending={{ cardId: "c1", calls: [ALLOW_CALL] as never }} onPending={() => {}} />
      </ToastProvider>,
    );
    expect(screen.getByText("It still needs your signature to allow tAAPL in your vault.")).toBeTruthy();
    expect(screen.getByText("Sign to finish")).toBeTruthy();
  });

  it("error shows the api sentence", async () => {
    routes({ [`/exits/${EXIT_TOKEN}/dismiss`]: new Error("You hold no tAAPL in your vault, so there is no exit plan to arm.") });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    const msg = await screen.findByText("You hold no tAAPL in your vault, so there is no exit plan to arm.");
    expect(msg.className).toContain("text-refuse");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("notes in order; past-line note has data-testid past-line", () => {
    const plan = exitPlanFixture({ pastLine: true });
    show(plan);
    const text = screen.getByTestId("exit-plan").textContent ?? "";
    const order = [plan.legs[0]!.sentence, plan.legs[1]!.sentence, PAST_NOTE, BASIS_NOTE, SHARE_NOTE].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const past = screen.getByTestId("past-line");
    expect(past.textContent).toBe(PAST_NOTE);
    expect(past.className).toContain("text-ink");
  });

  it("Change numbers checks bounds with the core messages and keeps edits", async () => {
    routes({ [ARM_PATH]: { parts: [part("c1", "armed"), part("c2", "armed")] } });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Change numbers" }));
    expect(await screen.findByText("Change numbers")).toBeTruthy();
    const tp = (await screen.findByLabelText(/Take profit at/)) as HTMLInputElement;
    const sl = screen.getByLabelText(/Stop loss at/) as HTMLInputElement;
    const share = screen.getByLabelText(/Share of your tAAPL to sell/) as HTMLInputElement;
    expect([tp.value, sl.value, share.value]).toEqual(["4", "6", "25"]);
    fireEvent.change(tp, { target: { value: "1" } });
    expect(await screen.findByText("Take profit must be at least 1.8% above what you paid: below that, the fees and slippage eat the gain.")).toBeTruthy();
    fireEvent.change(tp, { target: { value: "4" } });
    fireEvent.change(sl, { target: { value: "51" } });
    expect(await screen.findByText("Stop loss must be between 2% and 50% below what you paid.")).toBeTruthy();
    fireEvent.change(sl, { target: { value: "6" } });
    fireEvent.change(share, { target: { value: "30.5" } });
    expect(await screen.findByText("The share to sell must be a whole number from 1% to 100%.")).toBeTruthy();
    fireEvent.change(share, { target: { value: "25" } });
    fireEvent.change(tp, { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Arm both" }));
    await armInTray();
    await waitFor(() => expect(api).toHaveBeenCalledWith(ARM_PATH, "POST", { legs: ["stop_loss", "take_profit"], edits: { takeProfitPct: 10 } }));
  });
});
