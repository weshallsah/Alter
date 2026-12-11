// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.fn();
vi.mock("@/lib/client", () => ({ api: (...a: unknown[]) => apiMock(...a) }));
import { ReferencePrice, realSymbolOf, resetReferencePrices } from "./reference-price";

beforeEach(() => {
  resetReferencePrices();
  apiMock.mockReset();
});
afterEach(cleanup);

describe("ReferencePrice", () => {
  it("maps only the three test tokens", () => {
    expect(realSymbolOf("tAAPL")).toBe("AAPL");
    expect(realSymbolOf("AAPL")).toBeNull();
    expect(realSymbolOf("WETH")).toBeNull();
  });
  it("shows the price, the state text and the label beside a test token", async () => {
    apiMock.mockResolvedValue({ prices: [{ symbol: "AAPL", price: 341.38, updatedAt: "2026-12-11T19:35:47Z", state: "closed", text: "market closed, last close Fri 11 Dec 2026, 14:35 ET" }] });
    render(<ReferencePrice symbol="tAAPL" />);
    await waitFor(() => expect(screen.getByTestId("reference-price")).toBeTruthy());
    const t = screen.getByTestId("reference-price").textContent!;
    expect(t).toContain("341.38");
    expect(t).toContain("market closed, last close");
    expect(t).toContain("Real stock reference (Chainlink, Base mainnet). Display only.");
  });
  it("says unavailable when the feed is", async () => {
    apiMock.mockResolvedValue({ prices: [{ symbol: "TSLA", price: null, updatedAt: null, state: "unavailable", text: "x" }] });
    render(<ReferencePrice symbol="tTSLA" />);
    await waitFor(() => expect(screen.getByTestId("reference-price").textContent).toContain("Reference price unavailable"));
  });
  it("renders nothing for other tokens and does not call the api", () => {
    const { container } = render(<ReferencePrice symbol="WETH" />);
    expect(container.textContent).toBe("");
    expect(apiMock).not.toHaveBeenCalled();
  });
});
