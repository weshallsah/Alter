// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WatchPrepared, type WatchPreparedBlock } from "./watch-list";

// Acceptance tests, docs/watch/contract.md §8 (watch_prepared chat block) and §12, green at stage 9.
// The free-text fallback's block: the same fixed confirm as a WatchList row, never TradeBlock or MakeCard.

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));

const ALERT = "a1b2c3d4-0000-4000-8000-000000000001";
const TOKEN = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const trade: WatchPreparedBlock = {
  kind: "watch_prepared",
  alertId: ALERT,
  tokenSymbol: "tAAPL",
  reply: {
    prepared: {
      kind: "trade",
      block: { kind: "trade", side: "sell", tokenId: TOKEN, tokenSymbol: "tAAPL", amount: "0.003", alertId: ALERT },
      quote: { side: "sell", tokenId: TOKEN, symbol: "tAAPL", amountIn: "0.003", expectedOut: "0.00015", minOut: "0.0001485", outUnit: "ETH", slippageBps: 100 },
      agent: { can: true },
    },
  },
};

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe("WatchPrepared (the watch_prepared chat block)", () => {
  it("a prepared trade: the exact amount, one Confirm, no amount field, no way to sign, no /trade/prepare", () => {
    render(<WatchPrepared block={trade} />);
    expect(screen.getByText(/Confirm to sell 0\.003 tAAPL from your vault\./)).toBeTruthy();
    expect(screen.getByText(/for at least 0\.0001485 ETH/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: /sign/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/ownerSell|ownerSwap/);
    expect(api).not.toHaveBeenCalled();
  });

  it("Confirm posts /trade/orders with the alert and the same amount string, then reports acted", async () => {
    const onDone = vi.fn();
    api.mockResolvedValueOnce({ order: { id: "o1", status: "done", txId: `0x${"1".padStart(64, "0")}`, error: null } });
    render(<WatchPrepared block={trade} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/trade/orders", "POST", { side: "sell", tokenId: TOKEN, amount: "0.003", alertId: ALERT }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("acted", undefined));
    expect(api.mock.calls.filter((c) => c[0] === "/trade/prepare")).toHaveLength(0);
  });

  it("a buy refusal: the reason and 'Buy with {fits.amount} ETH instead', which answers 'buy {amount} eth'", async () => {
    const block: WatchPreparedBlock = {
      kind: "watch_prepared",
      alertId: ALERT,
      tokenSymbol: "tAAPL",
      reply: { refusal: { side: "buy", reason: "The agent has traded 0 of its 0.0002 ETH for today, so Alter can't make this trade for you.", fits: { amount: "0.0002", ethMoved: 0.0002 } } },
    };
    render(<WatchPrepared block={block} />);
    expect(screen.getByText(/so Alter can't make this trade for you/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sign/i })).toBeNull();
    api.mockResolvedValueOnce({ next: "chat" });
    fireEvent.click(screen.getByRole("button", { name: "Buy with 0.0002 ETH instead" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/watch/alerts/${ALERT}/answer`, "POST", { kind: "text", text: "buy 0.0002 eth" }));
  });

  it("a once card: the confirm text, no fields, Confirm card posts /cards with once and the alert", async () => {
    const prefill = {
      sourceText: "sell 33% if it falls 4% in 1h",
      conditions: { priceChangePct: -4, windowMin: 60, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: TOKEN, sellPct: 33 },
    };
    const sentence = "When tAAPL falls 4% or more within 60 minutes, sell 33% of tAAPL";
    const block: WatchPreparedBlock = {
      kind: "watch_prepared",
      alertId: ALERT,
      tokenSymbol: "tAAPL",
      reply: { prepared: { kind: "make_card", prefill, sentence, confirmText: `${sentence}. This card runs once: after its first trade it pauses itself.` } },
    };
    api.mockResolvedValueOnce({ card: { id: "c1", status: "armed" }, calls: [] });
    render(<WatchPrepared block={block} />);
    expect(screen.getByText(/This card runs once: after its first trade it pauses itself\./)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm card" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/cards", "POST", { ...prefill, confirmed: true, once: true, alertId: ALERT }));
  });
});
