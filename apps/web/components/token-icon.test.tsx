// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TokenMark } from "./dashboard/rows";
import { resetTokenIconCache, TokenIcon } from "./token-icon";

const CDN = "https://d1grbdlekdv9wn.cloudfront.net/icons/tokens";
const INDEX = {
  byId: { "0.0.2231533": `${CDN}/0.0.2231533.png`, "0.0.5449": `${CDN}/0.0.5449.png`, "0.0.9001": `${CDN}/0.0.9001.png` },
  bySymbol: { HBARX: `${CDN}/0.0.2231533.png`, USDC: `${CDN}/0.0.5449.png` },
};

const fetchMock = vi.fn();
beforeEach(() => {
  resetTokenIconCache();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(INDEX)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const img = () => screen.getByTestId("token-icon") as HTMLImageElement;

describe("TokenIcon", () => {
  it("shows a shipped logo at once, before the index loads", () => {
    render(<TokenIcon symbol="HBAR" />);
    expect(img().getAttribute("src")).toBe("/tokens/hbar.png");
  });

  it("shows any token's logo once the index loads", async () => {
    render(<TokenIcon symbol="HBARX" size={40} />);
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy(); // coin while loading
    await waitFor(() => expect(img().getAttribute("src")).toBe(`${CDN}/0.0.2231533.png`));
    expect(img().getAttribute("width")).toBe("40");
    expect(fetchMock).toHaveBeenCalledWith("/tokens/icons");
  });

  it("picks the token by ID over its symbol", async () => {
    render(<TokenIcon symbol="USDC" tokenId="0.0.9001" />);
    await waitFor(() => expect(img().getAttribute("src")).toBe(`${CDN}/0.0.9001.png`));
  });

  it("asks for the index once for a whole page of logos", async () => {
    render(
      <>
        <TokenIcon symbol="HBARX" />
        <TokenIcon symbol="USDC" />
        <TokenIcon tokenId="0.0.9001" symbol="" />
      </>,
    );
    await waitFor(() => expect(screen.getAllByTestId("token-icon")).toHaveLength(3));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the coin for a token with no logo", async () => {
    render(<TokenIcon symbol="ALPHA" tokenId="0.0.5599" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy();
    expect(screen.queryByTestId("token-icon")).toBeNull();
  });

  it("falls back to the coin when the logo fails to load", async () => {
    render(<TokenIcon symbol="HBARX" />);
    await waitFor(() => expect(img()).toBeTruthy());
    fireEvent.error(img());
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy();
  });

  it("shows coins, not an error, when the index can't load, and tries again later", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const { unmount } = render(<TokenIcon symbol="HBARX" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy();
    unmount();
    render(<TokenIcon symbol="HBARX" />);
    await waitFor(() => expect(img().getAttribute("src")).toBe(`${CDN}/0.0.2231533.png`));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is what TokenMark draws, badge and all", async () => {
    render(<TokenMark symbol="DAI" tokenId="0.0.2231533" by={<span data-testid="badge" />} />);
    await waitFor(() => expect(img().getAttribute("src")).toBe(`${CDN}/0.0.2231533.png`));
    expect(screen.getByTestId("badge")).toBeTruthy();
  });
});
