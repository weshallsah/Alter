// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDemoTokens, TokenPicker } from "./token-picker";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const pool = { state: "idle" } as never;

function mockTokens(tokens: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ tokens }), { status: 200, headers: { "content-type": "application/json" } })));
}

describe("TokenPicker", () => {
  beforeEach(resetDemoTokens);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("offers the deployed test tokens as buttons and hides the address box", async () => {
    mockTokens([
      { symbol: "tAAPL", name: "Test AAPL (testnet, not a real stock)", address: A },
      { symbol: "tNVDA", name: "Test NVDA (testnet, not a real stock)", address: B },
    ]);
    const onChange = vi.fn();
    render(<TokenPicker value="" onChange={onChange} pool={pool} buyEth={null} />);
    const btn = await screen.findByTestId("token-tAAPL");
    expect(screen.queryByPlaceholderText("0x…")).toBeNull();
    fireEvent.click(btn);
    expect(onChange).toHaveBeenCalledWith(A);
  });

  it("falls back to the address box when no tokens are deployed", async () => {
    mockTokens([]);
    render(<TokenPicker value="" onChange={() => {}} pool={pool} buyEth={null} />);
    await waitFor(() => expect(screen.getByPlaceholderText("0x…")).toBeTruthy());
  });

  it("keeps 'Another token' for any other address", async () => {
    mockTokens([{ symbol: "tAAPL", name: "Test AAPL", address: A }]);
    render(<TokenPicker value="" onChange={() => {}} pool={pool} buyEth={null} />);
    fireEvent.click(await screen.findByText("Another token"));
    expect(screen.getByPlaceholderText("0x…")).toBeTruthy();
  });

  it("with several selected: tokens are checkboxes, toggling reports the list and the first one", async () => {
    mockTokens([
      { symbol: "tAAPL", name: "Test AAPL", address: A },
      { symbol: "tNVDA", name: "Test NVDA", address: B },
    ]);
    const onChange = vi.fn();
    const onSelectedChange = vi.fn();
    const { rerender } = render(<TokenPicker value="" onChange={onChange} pool={pool} buyEth={null} selected={[]} onSelectedChange={onSelectedChange} />);
    fireEvent.click(await screen.findByTestId("token-tNVDA"));
    expect(onSelectedChange).toHaveBeenLastCalledWith([B]);
    expect(onChange).toHaveBeenLastCalledWith(B);
    rerender(<TokenPicker value={B} onChange={onChange} pool={pool} buyEth={null} selected={[B]} onSelectedChange={onSelectedChange} />);
    fireEvent.click(screen.getByTestId("token-tAAPL"));
    expect(onSelectedChange).toHaveBeenLastCalledWith([B, A]);
    rerender(<TokenPicker value={B} onChange={onChange} pool={pool} buyEth={null} selected={[B, A]} onSelectedChange={onSelectedChange} />);
    expect(screen.getByTestId("token-tNVDA").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTestId("token-tNVDA"));
    expect(onSelectedChange).toHaveBeenLastCalledWith([A]);
    expect(onChange).toHaveBeenLastCalledWith(A);
  });
});
