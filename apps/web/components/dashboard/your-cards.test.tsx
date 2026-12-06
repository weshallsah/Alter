// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardRow } from "@/lib/types";
import { CardsTile } from "./your-cards";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));

const card = {
  id: "c1",
  status: "armed",
  sentence: "When SAUCE falls 0.5% or more within 1 minute, buy SAUCE with 2 HBAR",
  tokenSymbol: "SAUCE",
} as unknown as CardRow;

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe("deleting a card from Your cards", () => {
  it("asks first, and Keep leaves the card alone", () => {
    render(<CardsTile cards={[card]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Delete card: ${card.sentence}` }));
    expect(screen.getByText("Delete this card?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByText("Delete this card?")).toBeNull();
    expect(api).not.toHaveBeenCalled();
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
