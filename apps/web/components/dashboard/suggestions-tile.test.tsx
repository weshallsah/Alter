// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import { resetTokenIconCache } from "@/components/token-icon";
import type { Suggestion, SuggestionsResponse } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { SuggestionsTile } from "./suggestions-tile";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

const SAUCE = "0.0.1183558";
const suggestion = (id: string, over: Partial<Suggestion> = {}): Suggestion => ({
  id,
  tokenId: SAUCE,
  tokenSymbol: "SAUCE",
  side: "buy",
  conditions: { priceChangePct: -5, windowMin: 240, minMinutesSinceLastTrade: 240, maxExposurePct: 50 },
  action: { tokenOut: SAUCE, sizeAmount: 1 },
  sentence: `When SAUCE falls 5% or more within 240 minutes, buy SAUCE with 1 HBAR (${id})`,
  evidence: { fires: 9, scored: 8, wins: 7, winRate: 0.875, medianMovePct: 2.4, horizonMin: 1440, from: "2026-11-06T00:00:00.000Z", to: "2026-12-06T00:00:00.000Z", pricePoints: 640, examples: [] },
  evidenceSentence: "In the last 30 days…",
  waiting: null,
  createdAt: "2026-12-06T06:00:00.000Z",
  refreshedAt: "2026-12-06T06:00:00.000Z",
  expiresAt: "2026-12-09T06:00:00.000Z",
  ...over,
});
const data = (...suggestions: Suggestion[]): SuggestionsResponse => ({ suggestions, lastRunAt: "2026-12-06T06:00:00.000Z" });

let refresh: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  resetTokenIconCache();
  api.mockReset();
  refresh = vi.fn<() => void>();
  w.wallet = fakeWallet();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ byId: {}, bySymbol: {} }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (d: SuggestionsResponse | null, props: { error?: string; onAccepted?: (id: string) => void } = {}) =>
  render(
    <ToastProvider>
      <SuggestionsTile data={d} refresh={refresh} {...props} />
    </ToastProvider>,
  );

describe("SuggestionsTile", () => {
  it("holds a skeleton while loading, and shows the error when the list cannot load", () => {
    const { unmount } = show(null);
    expect(screen.getByLabelText("Loading suggestions")).toBeTruthy();
    unmount();
    show(null, { error: "Could not load." });
    expect(screen.getByText("Could not load.")).toBeTruthy();
  });

  it("says when Alter last looked when there is nothing to suggest", () => {
    show({ suggestions: [], lastRunAt: null });
    expect(screen.getByTestId("suggestions-empty").textContent).toMatch(/^Alter has not looked yet/);
    cleanup();
    show(data());
    expect(screen.getByTestId("suggestions-empty").textContent).toMatch(/^Nothing to suggest right now\. Alter last looked/);
  });

  it("shows each rule with what it rests on, Accept and Dismiss, and that it is not a forecast", () => {
    show(data(suggestion("s1"), suggestion("s2", { side: "sell" })));
    const rows = screen.getAllByTestId("suggestion");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(/buy SAUCE with 1 HBAR \(s1\)/)).toBeTruthy();
    expect(within(rows[0]!).getByText("Right 7 of 8 times in 30 days · median 2.4% higher 24 h later")).toBeTruthy();
    expect(within(rows[1]!).getByText(/2\.4% lower 24 h later/)).toBeTruthy();
    expect(within(rows[0]!).getByTestId("arm-trigger").textContent).toContain("Accept");
    expect(within(rows[0]!).getByRole("button", { name: /^Dismiss suggestion/ })).toBeTruthy();
    expect(screen.getByLabelText("2 suggested")).toBeTruthy();
    expect(screen.getByText(/Found in past prices, not a forecast/)).toBeTruthy();
  });

  it("dismisses a rule: it leaves at once and the list is read again", async () => {
    api.mockResolvedValue({ suggestion: { id: "s1", status: "dismissed" } });
    show(data(suggestion("s1"), suggestion("s2")));
    fireEvent.click(screen.getAllByRole("button", { name: /^Dismiss suggestion/ })[0]!);
    await waitFor(() => expect(screen.getAllByTestId("suggestion")).toHaveLength(1));
    expect(api).toHaveBeenCalledWith("/suggestions/s1/dismiss", "POST");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("puts the rule back and says why when dismissing fails", async () => {
    api.mockRejectedValue(new Error("The request failed (HTTP 500)."));
    show(data(suggestion("s1")));
    fireEvent.click(screen.getByRole("button", { name: /^Dismiss suggestion/ }));
    expect(await screen.findByText("The request failed (HTTP 500).")).toBeTruthy();
    expect(screen.getAllByTestId("suggestion")).toHaveLength(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("accepts through the Arm tray: the api's accept endpoint, then the row shows Armed", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/wallet") return { wallet: { perTradeLimit: 2, dailyCap: 10 } };
      if (path === "/suggestions/s1/accept") return { card: { id: "card-1", status: "armed" }, calls: [] };
      return {};
    });
    const onAccepted = vi.fn();
    show(data(suggestion("s1")), { onAccepted });
    fireEvent.click(screen.getByTestId("arm-trigger"));
    expect(await screen.findByText("Accept this suggestion")).toBeTruthy();
    expect(screen.getByText(/Alter found this rule in past prices/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Accept and arm" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/suggestions/s1/accept", "POST", {}));
    await waitFor(() => expect(onAccepted).toHaveBeenCalledWith("card-1"));
    expect(refresh).toHaveBeenCalled();
    // Armed here: no Dismiss any more.
    expect(screen.queryByRole("button", { name: /^Dismiss suggestion/ })).toBeNull();
  });

  it("keeps an accepted rule that still needs a signature, ready to finish", () => {
    const call = { contractId: "0.0.7001", fn: "setTokenAllowed", args: ["0x01", true], gas: 100000, label: "Let your vault trade SAUCE" };
    show(data(suggestion("s1", { waiting: { cardId: "card-1", calls: [call] } as Suggestion["waiting"] })));
    expect(screen.getByTestId("arm-trigger").textContent).toContain("Sign to finish");
    expect(screen.getByText(/It still needs your signature to allow SAUCE/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Dismiss suggestion/ })).toBeNull();
  });
});
