// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_CHAT_EVENT, type WatchChatRequest } from "./watch-dock";
import { WatchList, type AlertView } from "./watch-list";

// Acceptance tests, docs/watch/contract.md §12 (watch-list), green at stage 9.

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));

const alert = (o: Partial<AlertView> = {}): AlertView => ({
  id: "a1b2c3d4-0000-4000-8000-000000000001",
  tokenId: "0xcac85009c63e8685256cb729fffbba85830047ef",
  tokenSymbol: "tTSLA",
  realTicker: "TSLA",
  direction: "fall",
  confidence: "low",
  trigger: "news",
  text: "tTSLA is likely to fall (low confidence). 2 sources report bad news in the last 2 h. I'd sell 25% now. What about you?",
  counts: null,
  headlines: [
    { title: "Tesla (TSLA) stock crashes 10% as SpaceX merger talks collapse", publisher: "Electrek", url: "https://news.google.com/rss/articles/x", at: "2026-12-14T15:30:00.000Z" },
    { title: "SpaceX, Tesla end merger talks after price disagreements, TSLA stock dives", publisher: "SiliconANGLE", url: "https://news.google.com/rss/articles/y", at: "2026-12-14T15:40:00.000Z" },
  ],
  move: { side: "sell", pct: 25 },
  status: "pending",
  reason: null,
  fixture: false,
  chatOrderId: null,
  cardId: null,
  createdAt: "2026-12-14T16:00:00.000Z",
  expiresAt: "2026-12-14T17:00:00.000Z",
  decidedAt: null,
  ...o,
});
const ANSWER = "/watch/alerts/a1b2c3d4-0000-4000-8000-000000000001/answer";

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe("WatchList", () => {
  it("renders the alert text and its headlines in a watch-list", () => {
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    expect(screen.getByTestId("watch-list")).toBeTruthy();
    expect(screen.getAllByTestId("watch-alert")).toHaveLength(1);
    expect(screen.getByText(alert().text)).toBeTruthy();
    expect(screen.getByText(/SpaceX merger talks collapse/)).toBeTruthy();
    expect(screen.getByText(/Electrek/)).toBeTruthy();
  });

  it("shows Do it, Something else and Ignore when there is a move; hides Do it when move is null", () => {
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    expect(screen.getByRole("button", { name: "Do it" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Something else" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ignore" })).toBeTruthy();
    cleanup();
    render(<WatchList alerts={[alert({ move: null })]} onDone={() => {}} />);
    expect(screen.queryByRole("button", { name: "Do it" })).toBeNull();
    expect(screen.getByRole("button", { name: "Something else" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ignore" })).toBeTruthy();
  });

  it("Something else → a field → Send posts kind: text with what the owner typed", async () => {
    api.mockResolvedValue({ next: "chat" });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Something else" }));
    const field = screen.getByRole("textbox") as HTMLInputElement | HTMLTextAreaElement;
    expect(field.maxLength).toBe(300);
    fireEvent.change(field, { target: { value: "sell 50%" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(ANSWER, "POST", { kind: "text", text: "sell 50%" }));
  });

  it("{ next: 'chat' } hands the text to the dock: openWatchChat(alertId, text), the row says so and stays pending", async () => {
    const asked: WatchChatRequest[] = [];
    const listen = (e: Event) => asked.push((e as CustomEvent<WatchChatRequest>).detail);
    window.addEventListener(WATCH_CHAT_EVENT, listen);
    try {
      api.mockResolvedValue({ next: "chat" });
      const onDone = vi.fn();
      render(<WatchList alerts={[alert()]} onDone={onDone} />);
      fireEvent.click(screen.getByRole("button", { name: "Something else" }));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "maybe sell some later" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      expect(await screen.findByText("Alter answers this in the chat.")).toBeTruthy();
      expect(asked).toEqual([{ alertId: alert().id, text: "maybe sell some later" }]);
      expect(onDone).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(WATCH_CHAT_EVENT, listen);
    }
  });

  it("Cancel closes the field without posting", () => {
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Something else" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });

  it("a refused answer shows the reason and 'Sell {fits.amount} {symbol} instead'", async () => {
    api.mockResolvedValue({ refusal: { side: "sell", reason: "That is over today's cap, so Alter can't make this trade for you.", fits: { amount: "0.12", pct: 6.5, ethMoved: 0.0001 } } });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    await waitFor(() => expect(screen.getByText(/over today's cap/)).toBeTruthy());
    expect(api).toHaveBeenCalledWith(ANSWER, "POST", { kind: "do_it" });
    expect(screen.getByRole("button", { name: "Sell 0.12 tTSLA instead" })).toBeTruthy();
  });

  it("a refusal with fits null offers no smaller size", async () => {
    api.mockResolvedValue({ refusal: { side: "sell", reason: "The vault is paused, so Alter can't make this trade for you.", fits: null } });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    await waitFor(() => expect(screen.getByText(/vault is paused/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: /instead$/ })).toBeNull();
  });

  it("Ignore posts kind: ignore and reports the row as ignored", async () => {
    api.mockResolvedValue({ alert: { id: alert().id, status: "ignored" } });
    const onDone = vi.fn();
    render(<WatchList alerts={[alert()]} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Ignore" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(alert().id, "ignored", undefined));
    expect(api).toHaveBeenCalledWith(ANSWER, "POST", { kind: "ignore" });
  });

  it("an expired alert reads 'This alert ran out. Nothing was traded.' and offers no buttons", () => {
    render(<WatchList alerts={[alert({ status: "expired" })]} onDone={() => {}} />);
    expect(screen.getByText("This alert ran out. Nothing was traded.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Do it" })).toBeNull();
  });

  it("a failed alert reads 'Didn't go through: {reason} Nothing was traded.'", () => {
    render(<WatchList alerts={[alert({ status: "failed", reason: "An order is already open for tTSLA." })]} onDone={() => {}} />);
    expect(screen.getByText("Didn't go through: An order is already open for tTSLA. Nothing was traded.")).toBeTruthy();
  });

  it("shows 'Built from recorded data.' only for a fixture alert", () => {
    render(<WatchList alerts={[alert({ fixture: true })]} onDone={() => {}} />);
    expect(screen.getByText("Built from recorded data.")).toBeTruthy();
    cleanup();
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    expect(screen.queryByText("Built from recorded data.")).toBeNull();
  });

  it("shows the counts line for a pattern alert", () => {
    render(
      <WatchList
        alerts={[alert({ trigger: "pattern", confidence: "medium", counts: { similar: 7, fell: 6, rose: 0, baseFell: 0.3, baseRose: 0.2, horizonH: 4 } })]}
        onDone={() => {}}
      />,
    );
    expect(screen.getByText("6 of 7 similar moments fell more than 1% in 4 h; usually 30%. Sureness: medium.")).toBeTruthy();
  });

  it("'Sell {fits.amount} {symbol} instead' answers with exactly that sell", async () => {
    api.mockResolvedValueOnce({ refusal: { side: "sell", reason: "That is over today's cap, so Alter can't make this trade for you.", fits: { amount: "0.12", pct: 6.5, ethMoved: 0.0001 } } });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    const instead = await screen.findByRole("button", { name: "Sell 0.12 tTSLA instead" });
    api.mockResolvedValueOnce({ next: "chat" });
    fireEvent.click(instead);
    await waitFor(() => expect(api).toHaveBeenLastCalledWith(ANSWER, "POST", { kind: "text", text: "sell 0.12 tTSLA" }));
  });

  it("a refused buy offers a smaller buy, never a sell: 'Buy with {fits.amount} ETH instead' posts 'buy {amount} eth'", async () => {
    const rise = alert({ direction: "rise", move: { side: "buy", eth: 0.001 } });
    api.mockResolvedValueOnce({ refusal: { side: "buy", reason: "The agent has traded 0 of its 0.0002 ETH for today, so Alter can't make this trade for you.", fits: { amount: "0.0002", ethMoved: 0.0002 } } });
    render(<WatchList alerts={[rise]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    const instead = await screen.findByRole("button", { name: "Buy with 0.0002 ETH instead" });
    expect(screen.queryByRole("button", { name: /^Sell/ })).toBeNull();
    api.mockResolvedValueOnce({ next: "chat" });
    fireEvent.click(instead);
    await waitFor(() => expect(api).toHaveBeenLastCalledWith(ANSWER, "POST", { kind: "text", text: "buy 0.0002 eth" }));
  });

  it("an ignored alert says until when Watch stays quiet: decidedAt + 1 h, New York time", async () => {
    render(<WatchList alerts={[alert({ status: "ignored", decidedAt: "2026-12-14T15:50:00.000Z" })]} onDone={() => {}} />);
    expect(screen.getByText("Ignored. Watch stays quiet about tTSLA until 11:50. Nothing was traded.")).toBeTruthy();
    cleanup();
    api.mockResolvedValue({ alert: { id: alert().id, status: "ignored", decidedAt: "2026-12-14T16:05:00.000Z" } });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Ignore" }));
    expect(await screen.findByText("Ignored. Watch stays quiet about tTSLA until 12:05. Nothing was traded.")).toBeTruthy();
  });
});

describe("WatchList: the confirm tap (agent path only)", () => {
  const PREPARED = {
    prepared: {
      kind: "trade",
      block: { kind: "trade", side: "sell", tokenId: alert().tokenId, tokenSymbol: "tTSLA", amount: "0.617283945061728394", alertId: alert().id },
      quote: { side: "sell", tokenId: alert().tokenId, symbol: "tTSLA", amountIn: "0.617283945061728394", expectedOut: "0.0123", minOut: "0.012177", outUnit: "ETH", slippageBps: 100 },
      agent: { can: true },
    },
  };

  it("Do it shows the exact prepared amount, a Confirm and no way to sign it yourself", async () => {
    api.mockResolvedValueOnce(PREPARED);
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    expect(await screen.findByText(/Confirm to sell 0\.617283945061728394 tTSLA from your vault\./)).toBeTruthy();
    expect(screen.getByText(/for at least 0\.012177 ETH/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /sign/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/ownerSell|ownerSwap/);
    // The api is asked to prepare once, by /answer, never by /trade/prepare.
    expect(api.mock.calls.filter((c) => c[0] === "/trade/prepare")).toHaveLength(0);
  });

  it("Confirm posts /trade/orders with the alert and the same amount string, then reports acted", async () => {
    const onDone = vi.fn();
    api.mockResolvedValueOnce(PREPARED).mockResolvedValueOnce({ order: { id: "o1", status: "done", txId: `0x${"1".padStart(64, "0")}`, error: null } });
    render(<WatchList alerts={[alert()]} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/trade/orders", "POST", { side: "sell", tokenId: alert().tokenId, amount: "0.617283945061728394", alertId: alert().id }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(alert().id, "acted", undefined));
  });

  it("Cancel goes back to the three answers and posts nothing more", async () => {
    api.mockResolvedValueOnce(PREPARED);
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Do it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Do it" })).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("a conditional answer shows the once card and its confirm text; Confirm card posts /cards with once and the alert", async () => {
    const prefill = {
      sourceText: "sell 30% if it falls 3% in 1h",
      conditions: { priceChangePct: -3, windowMin: 60, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: alert().tokenId, sellPct: 30 },
    };
    const sentence = "When tTSLA falls 3% or more within 60 minutes, sell 30% of tTSLA";
    api
      .mockResolvedValueOnce({ prepared: { kind: "make_card", prefill, sentence, confirmText: `${sentence}. This card runs once: after its first trade it pauses itself.` } })
      .mockResolvedValueOnce({ card: { id: "c1", status: "armed" }, calls: [] });
    render(<WatchList alerts={[alert()]} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Something else" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "sell 30% if it falls 3% in 1h" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/This card runs once: after its first trade it pauses itself\./)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm card" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/cards", "POST", { ...prefill, confirmed: true, once: true, alertId: alert().id }));
  });
});
