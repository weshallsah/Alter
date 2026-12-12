// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import { resetDemoTokens } from "@/lib/demo-tokens";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import { MakeCardTile } from "./make-card-tile";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

beforeEach(() => {
  localStorage.clear();
  resetDemoTokens();
  w.wallet = fakeWallet();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("demo-tokens")) return new Response(JSON.stringify({ tokens: [{ symbol: "tAAPL", name: "Test AAPL", address: A }, { symbol: "tNVDA", name: "Test NVDA", address: B }] }));
      if (url.startsWith("/tokens/price?")) return new Response(JSON.stringify({ symbol: url.includes(A) ? "tAAPL" : "tNVDA", poolEth: 12 }));
      return new Response("{}", { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MakeCardTile with several stocks", () => {
  it("lists every stock's card and arms them all from one button", async () => {
    render(
      <ToastProvider>
        <MakeCardTile account={"0x000000000000000000000000000000000000002a"} cards={[]} onArmed={() => {}} />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByTestId("token-tAAPL"));
    fireEvent.click(await screen.findByTestId("token-tNVDA"));
    const list = await screen.findByTestId("combined-arm-list");
    expect(list.textContent).toMatch(/When tAAPL falls/);
    expect(list.textContent).toMatch(/When tNVDA falls/);
    const triggers = screen.getAllByTestId("arm-trigger");
    expect(triggers).toHaveLength(1);
    expect(triggers[0]!.textContent).toContain("Arm 2 cards");
  });
});
