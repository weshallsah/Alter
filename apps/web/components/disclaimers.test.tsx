// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DisclaimerFooter, Disclaimers, TestStockTag } from "@/components/disclaimers";
import { isTestStock, withTestNote } from "@/lib/disclaimers";

afterEach(cleanup);

describe("disclaimers", () => {
  it("the footer shows all three disclaimers", () => {
    render(<DisclaimerFooter />);
    expect(screen.getByRole("contentinfo").textContent).toContain("tAAPL, tNVDA and tTSLA are practice stocks on Base Sepolia. They are not real shares");
    expect(screen.getByText(/only for eligible people outside the United States/)).toBeTruthy();
    expect(screen.getByText("Alter gives no investment advice.")).toBeTruthy();
    expect(screen.getByText("Base Sepolia test network only.")).toBeTruthy();
  });

  it("a subset renders only what was asked for", () => {
    render(<Disclaimers only={[3]} />);
    expect(screen.getByText("Alter gives no investment advice.")).toBeTruthy();
    expect(screen.queryByText(/eligible/)).toBeNull();
  });

  it("test tokens carry the testnet note and others do not", () => {
    const { container, rerender } = render(<TestStockTag symbol="tAAPL" />);
    expect(container.textContent).toContain("(testnet, not a real stock)");
    rerender(<TestStockTag symbol="WETH" />);
    expect(container.textContent).toBe("");
    expect(isTestStock("tNVDA")).toBe(true);
    expect(withTestNote("tTSLA")).toBe("tTSLA (testnet, not a real stock)");
    expect(withTestNote("USDC")).toBe("USDC");
  });
});
