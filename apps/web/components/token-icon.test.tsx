// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TokenMark } from "./dashboard/rows";
import { TokenIcon } from "./token-icon";

afterEach(cleanup);

const img = () => screen.getByTestId("token-icon") as HTMLImageElement;

describe("TokenIcon", () => {
  it("shows a shipped logo at once", () => {
    render(<TokenIcon symbol="ETH" size={40} />);
    expect(img().getAttribute("src")).toBe("/tokens/eth.svg");
    expect(img().getAttribute("width")).toBe("40");
  });

  it("keeps the coin for a token with no shipped logo", () => {
    render(<TokenIcon symbol="tAAPL" tokenId="0x0000000000000000000000000000000000001234" />);
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy();
    expect(screen.queryByTestId("token-icon")).toBeNull();
  });

  it("falls back to the coin when the logo fails to load", () => {
    render(<TokenIcon symbol="ETH" />);
    fireEvent.error(img());
    expect(screen.getByTestId("token-icon-fallback")).toBeTruthy();
  });

  it("is what TokenMark draws, badge and all", () => {
    render(<TokenMark symbol="ETH" by={<span data-testid="badge" />} />);
    expect(img().getAttribute("src")).toBe("/tokens/eth.svg");
    expect(screen.getByTestId("badge")).toBeTruthy();
  });
});
