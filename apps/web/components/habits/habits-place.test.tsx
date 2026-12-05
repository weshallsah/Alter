// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { FoundHabit, HabitsResponse } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import recorded from "./fixtures/sauce-0.0.11722872.json";
import { HabitsPlace } from "./habits-place";

const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/habits",
  useSearchParams: () => new URLSearchParams(),
}));

const found = { ...(recorded.habit as unknown as FoundHabit), card: null };
const response: HabitsResponse = {
  account: "0.0.42",
  network: "testnet",
  isOwner: true,
  source: "live",
  label: null,
  note: null,
  period: { from: "2026-12-04T00:00:00Z", to: "2026-12-05T00:00:00Z" },
  tradeCount: 20,
  seededTradeCount: 0,
  habits: [found],
} as HabitsResponse;

beforeEach(() => {
  localStorage.clear();
  w.wallet = fakeWallet();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/habits?")) return new Response(JSON.stringify(response));
      if (url.startsWith("/habits/prices?")) return new Response(JSON.stringify({ points: recorded.prices }));
      if (url === "/api/cards") return new Response(JSON.stringify({ cards: [] }));
      return new Response("{}", { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("HabitsPlace", () => {
  it("finishes the read it starts on its own, even after StrictMode's remount", async () => {
    render(
      <StrictMode>
        <ToastProvider>
          <HabitsPlace />
        </ToastProvider>
      </StrictMode>,
    );
    // The signed-in account is read without a tap, in plain words.
    expect(await screen.findByText("Reading your SaucerSwap trades")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("habit-list")).toBeTruthy(), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByTestId("reading")).toBeNull());
    expect(screen.getByTestId("read-summary").textContent).toContain("20 trades · since 4 Dec");
  });
});
