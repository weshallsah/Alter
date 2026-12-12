// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { Suggestion, SuggestionsResponse } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { SuggestionsTile } from "./suggestions-tile";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
// The Charter editor (tested with the chat blocks) needs the app's vault state; here it only has to open.
vi.mock("@/app/(app)/chat/blocks/charter-block", () => ({
  CharterBlock: ({ propose, onSaved }: { propose?: { dailyCapEth?: number }; onSaved?: () => void }) => (
    <button type="button" data-testid="charter-editor" data-cap={propose?.dailyCapEth} onClick={() => onSaved?.()}>
      Sign
    </button>
  ),
}));

const ACME = "0x0000000000000000000000000000000000120f46";
const suggestion = (id: string, over: Partial<Suggestion> = {}): Suggestion => ({
  id,
  tokenId: ACME,
  tokenSymbol: "ACME",
  side: "buy",
  conditions: { priceChangePct: -5, windowMin: 240, minMinutesSinceLastTrade: 240, maxExposurePct: 50 },
  action: { tokenOut: ACME, sizeAmount: 1 },
  sentence: `When ACME falls 5% or more within 240 minutes, buy ACME with 1 ETH (${id})`,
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
    expect(within(rows[0]!).getByText(/buy ACME with 1 ETH \(s1\)/)).toBeTruthy();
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
    const call = { contractId: "0x0000000000000000000000000000000000001b59", fn: "setTokenAllowed", args: ["0x01", true], gas: 100000, label: "Let your vault trade ACME" };
    show(data(suggestion("s1", { waiting: { cardId: "card-1", calls: [call] } as Suggestion["waiting"] })));
    expect(screen.getByTestId("arm-trigger").textContent).toContain("Sign to finish");
    expect(screen.getByText(/It still needs your signature to allow ACME/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Dismiss suggestion/ })).toBeNull();
  });

  it("shows what the coach found under Fix this, and Apply calls the coach and refreshes the cards", async () => {
    const CARD = "8d4f9ea6-1b4a-4e3b-a6db-1a590e04a023";
    const key = `${CARD}:slippage`;
    const finding = {
      key,
      check: "slippage",
      cardId: CARD,
      tokenSymbol: "tAAPL",
      refusals: 2,
      lastAt: "2026-12-12T15:50:23.000Z",
      mistake: "Your tAAPL buys of 0.01 ETH are too big for tAAPL's market, which holds only 0.0207 ETH: each buy would push the price about 32.8% against you, and your Charter allows 1%.",
      fixText: "Apply sets this card to 0.00013 ETH a trade, which fits your limit.",
      fix: { kind: "resize", cardId: CARD, fromEth: 0.01, toEth: 0.00013 },
      numbers: {},
    };
    api.mockImplementation(async (path: string) => (path === "/coach" ? { findings: [finding] } : {}));
    const onAccepted = vi.fn();
    show(data(), { onAccepted });
    const row = await screen.findByTestId("coach-finding");
    expect(screen.getByText("Fix this")).toBeTruthy();
    expect(within(row).getByText(finding.mistake)).toBeTruthy();
    expect(within(row).getByText("Refused 2 times in the last 7 days.")).toBeTruthy();
    // With something to fix, the tile does not also say there is nothing to suggest.
    expect(screen.queryByTestId("suggestions-empty")).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(within(row).getByText("Applied.")).toBeTruthy());
    expect(api).toHaveBeenCalledWith(`/coach/${encodeURIComponent(key)}/apply`, "POST");
    expect(onAccepted).toHaveBeenCalledWith(CARD);
  });

  it("a fix signed in the wallet opens the Charter editor under the row with what to set", async () => {
    const finding = { key: "owner:daily_cap", check: "daily_cap", cardId: null, tokenSymbol: null, refusals: 3, lastAt: "2026-12-12T12:00:00.000Z", mistake: "Your cards spent 0.02 ETH today.", fixText: "Apply opens your Charter to raise the daily cap to 0.03 ETH.", fix: { kind: "raise_daily_cap", toEth: 0.03 }, numbers: {} };
    api.mockImplementation(async (path: string) => {
      if (path === "/coach") return { findings: [finding] };
      if (path.endsWith("/apply")) return { applied: null, sign: { what: "daily_cap", toEth: 0.03, hint: "Set your daily cap to 0.03 ETH, then sign in your wallet." } };
      return {};
    });
    show(data());
    const row = await screen.findByTestId("coach-finding");
    expect(within(row).getByText("Refused 3 times today.")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));
    const sign = await within(row).findByTestId("coach-sign");
    expect(within(sign).getByText("Set your daily cap to 0.03 ETH, then sign in your wallet.")).toBeTruthy();
    // The editor opens with the proposed cap filled in.
    expect(within(sign).getByTestId("charter-editor").getAttribute("data-cap")).toBe("0.03");
    expect(within(row).queryByText("Applied.")).toBeNull();
    // Once signed and saved, the row settles.
    fireEvent.click(within(sign).getByTestId("charter-editor"));
    expect(await within(row).findByText("Applied.")).toBeTruthy();
    expect(within(row).queryByTestId("coach-sign")).toBeNull();
  });

  it("Watch (docs/watch/contract.md §8, green at stage 9): a section titled Watch, above Fix this, with the owner's alerts", async () => {
    const CARD = "8d4f9ea6-1b4a-4e3b-a6db-1a590e04a023";
    const finding = { key: `${CARD}:slippage`, check: "slippage", cardId: CARD, tokenSymbol: "tAAPL", refusals: 2, lastAt: "2026-12-12T15:50:23.000Z", mistake: "Too big.", fixText: "Apply.", fix: { kind: "resize", cardId: CARD, fromEth: 0.01, toEth: 0.00013 }, numbers: {} };
    const alert = {
      id: "a1b2c3d4-0000-4000-8000-000000000001", tokenId: ACME, tokenSymbol: "ACME", realTicker: "ACME", direction: "fall", confidence: "low", trigger: "news",
      text: "ACME is likely to fall (low confidence). 2 sources report bad news in the last 2 h. I'd sell 25% now. What about you?",
      counts: null, headlines: [], move: { side: "sell", pct: 25 }, status: "pending", reason: null, fixture: false, chatOrderId: null, cardId: null,
      createdAt: "2026-12-14T16:00:00.000Z", expiresAt: "2026-12-14T17:00:00.000Z", decidedAt: null,
    };
    api.mockImplementation(async (path: string) => (path === "/coach" ? { findings: [finding] } : path.startsWith("/watch/alerts") ? { alerts: [alert] } : {}));
    show(data(suggestion("s1")));
    await screen.findByTestId("coach");
    await waitFor(() => expect(screen.queryByTestId("watch"), "not implemented: Watch section in SuggestionsTile (contract §8, stage 9)").not.toBeNull());
    const watch = screen.getByTestId("watch");
    expect(within(watch).getByText("Watch")).toBeTruthy();
    expect(within(watch).getByText(alert.text)).toBeTruthy();
    // Above "Fix this".
    expect(watch.compareDocumentPosition(screen.getByTestId("coach")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(api.mock.calls.some((c) => c[0] === "/watch/alerts?status=recent")).toBe(true);
  });
});
