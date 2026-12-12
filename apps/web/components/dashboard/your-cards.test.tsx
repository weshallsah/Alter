// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardRow } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { cardSide, CardsTile, groupCards } from "./your-cards";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
// The edit tray reads the wallet, as every tray does.
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

const card = {
  id: "c1",
  status: "armed",
  sentence: "When ACME falls 0.5% or more within 1 minute, buy ACME with 2 ETH",
  tokenSymbol: "ACME",
} as unknown as CardRow;

beforeEach(() => {
  api.mockReset();
  w.wallet = fakeWallet();
});
afterEach(cleanup);

describe("deleting a card from Your cards", () => {
  it("asks first, and Keep leaves the card alone", () => {
    render(<CardsTile cards={[card]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Delete card: ${card.sentence}` }));
    expect(screen.getByText("Delete this card?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByText("Delete this card?")).toBeNull();
    expect(api.mock.calls.filter(([path]) => path !== "/demo-tokens")).toEqual([]);
  });

  it("deletes on confirm and refreshes the list", async () => {
    api.mockResolvedValue({ card: { ...card, status: "rejected" } });
    const refresh = vi.fn();
    render(<CardsTile cards={[card]} refresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: `Delete card: ${card.sentence}` }));
    fireEvent.click(screen.getByRole("button", { name: `Delete ${card.sentence}` }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith("/cards/c1/delete", "POST");
  });

  it("shows the server's error and keeps the question open", async () => {
    api.mockImplementation(async (...args: unknown[]) => {
      const path = String(args[0]);
      if (path.endsWith("/delete")) throw new Error("No card with that ID.");
      return {};
    });
    render(<CardsTile cards={[card]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Delete card: ${card.sentence}` }));
    fireEvent.click(screen.getByRole("button", { name: `Delete ${card.sentence}` }));
    expect(await screen.findByText("No card with that ID.")).toBeTruthy();
    expect(screen.getByText("Delete this card?")).toBeTruthy();
  });
});

describe("telling buy cards from sell cards", () => {
  const ACME = "0x0000000000000000000000000000000000120f46";
  const make = (id: string, side: "buy" | "sell", status = "armed") =>
    ({
      id,
      status,
      sentence: `${side} card ${id}`,
      tokenSymbol: "ACME",
      action: side === "sell" ? { side: "sell", tokenOut: ACME, sellPct: 25 } : { tokenOut: ACME, sizeAmount: 1 },
    }) as unknown as CardRow;

  it("reads the side from the action; a card saved before selling existed is a buy", () => {
    expect(cardSide(make("a", "sell"))).toBe("sell");
    expect(cardSide(make("b", "buy"))).toBe("buy");
    expect(cardSide({ action: { side: "buy", tokenOut: ACME, sizeAmount: 1 } })).toBe("buy");
    expect(cardSide(card)).toBe("buy"); // no action at all
  });

  it("groups buys first, then sells, each under a heading, keeping each kind's order", () => {
    const rows = groupCards([make("s1", "sell"), make("b1", "buy"), make("s2", "sell"), make("b2", "buy")]);
    expect(rows.map((r) => (r.kind === "heading" ? `${r.side}:${r.count}` : r.card.id))).toEqual(["buy:2", "b1", "b2", "sell:2", "s1", "s2"]);
  });

  it("adds no heading when every card is the same kind", () => {
    expect(groupCards([make("b1", "buy"), make("b2", "buy")]).map((r) => r.kind)).toEqual(["card", "card"]);
    expect(groupCards([make("s1", "sell")]).map((r) => r.kind)).toEqual(["card"]);
    expect(groupCards([])).toEqual([]);
  });

  it("shows headings with counts and marks every row Buys or Sells beside On or Paused", () => {
    render(<CardsTile cards={[make("s1", "sell", "paused"), make("b1", "buy"), make("b2", "buy")]} refresh={() => {}} />);
    expect(screen.getByTestId("cards-heading-buy").textContent).toBe("Buy cards · 2");
    expect(screen.getByTestId("cards-heading-sell").textContent).toBe("Sell cards · 1");
    const rows = screen.getAllByTestId("card-row");
    expect(rows.map((r) => r.getAttribute("data-side"))).toEqual(["buy", "buy", "sell"]);
    expect(within(rows[0]!).getByText("Buys")).toBeTruthy();
    expect(within(rows[0]!).getByText("· On")).toBeTruthy();
    expect(within(rows[2]!).getByText("Sells")).toBeTruthy();
    expect(within(rows[2]!).getByText("· Paused")).toBeTruthy();
  });

  it("still marks each row when there is only one kind, without headings", () => {
    render(<CardsTile cards={[make("s1", "sell")]} refresh={() => {}} />);
    expect(screen.queryByTestId("cards-heading-sell")).toBeNull();
    expect(within(screen.getByTestId("card-row")).getByText("Sells")).toBeTruthy();
  });

  it("leaves cards that are neither on nor paused out of the groups and counts", () => {
    render(<CardsTile cards={[make("b1", "buy"), make("s1", "sell", "pending_allow")]} refresh={() => {}} />);
    expect(screen.getAllByTestId("card-row")).toHaveLength(1);
    expect(screen.queryByTestId("cards-heading-buy")).toBeNull();
  });
});

describe("editing a card from Your cards", () => {
  const full = {
    id: "c9",
    status: "armed",
    sentence: "When ACME falls 0.5% or more within 1 minute, buy ACME with 2 ETH",
    tokenSymbol: "ACME",
    sourceText: "Made by you: …",
    conditions: { priceChangePct: -0.5, windowMin: 1, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
    action: { tokenOut: "0xacme", sizeAmount: 2 },
  } as unknown as CardRow;

  it("the pencil opens Change numbers with the card's numbers; Save sends the new ones and refreshes", async () => {
    api.mockResolvedValue({ card: full });
    const refresh = vi.fn();
    render(<CardsTile cards={[full]} refresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: `Edit card: ${full.sentence}` }));
    const dip = (await screen.findByLabelText(/Buy after a dip of/)) as HTMLInputElement;
    const size = screen.getByLabelText(/Spend on ACME/) as HTMLInputElement;
    expect(dip.value).toBe("0.5");
    expect(size.value).toBe("2");
    fireEvent.change(dip, { target: { value: "1.5" } });
    fireEvent.change(size, { target: { value: "0.001" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/cards/c9/edit", "POST", { priceChangePct: -1.5, sizeAmount: 0.001, minMinutesSinceLastTrade: 5 }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows the server's reason when the new numbers are refused", async () => {
    api.mockRejectedValue(new Error("A card with exactly these numbers is already on. Change a number to add another one."));
    render(<CardsTile cards={[full]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Edit card: ${full.sentence}` }));
    fireEvent.change(await screen.findByLabelText(/Spend on ACME/), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("A card with exactly these numbers is already on. Change a number to add another one.")).toBeTruthy();
  });
});
