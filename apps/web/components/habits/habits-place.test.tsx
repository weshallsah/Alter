// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { FoundHabit, HabitsResponse } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { fakeWallet } from "@/test/fake-wallet";
import recorded from "./fixtures/vault-habit.json";
import { HabitsPlace } from "./habits-place";

const w = vi.hoisted(() => {
  // The token a new card starts on: read when make-card loads, so set before the imports run.
  process.env.NEXT_PUBLIC_DEFAULT_TOKEN = "0x0000000000000000000000000000000000120f46";
  return { wallet: null as unknown as Wallet };
});
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/habits",
  useSearchParams: () => new URLSearchParams(),
}));

const found = { ...(recorded.habit as unknown as FoundHabit), card: null };
const response: HabitsResponse = {
  account: "0x000000000000000000000000000000000000002a",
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
      if (url.startsWith("/tokens/price?")) return new Response(JSON.stringify({ symbol: "SAUCE", poolEth: 12 }));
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
    expect(await screen.findByText("Reading your vault's trades")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("habit-list")).toBeTruthy(), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByTestId("reading")).toBeNull());
    expect(screen.getByTestId("read-summary").textContent).toContain("20 trades · since 4 Dec");
  });

  it("opens Make your own card from +, shows the card sentence and refuses a wait under the floor", async () => {
    render(
      <ToastProvider>
        <HabitsPlace />
      </ToastProvider>,
    );
    const add = await screen.findByRole("button", { name: "Make your own card" });
    expect(screen.queryByTestId("make-card")).toBeNull();
    fireEvent.click(add);
    await screen.findByText(/^When SAUCE falls/);
    const sentence = await screen.findByTestId("made-sentence");
    expect(sentence.textContent).toBe("When SAUCE falls 0.5% or more within 1 minute, buy SAUCE with 0.0001 ETH, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.");
    expect(screen.getByText("It runs beside your other cards, also other SAUCE cards. When several match one price move, only the one with the deepest trigger trades.")).toBeTruthy();

    const wait = screen.getByTestId("make-card").querySelector<HTMLInputElement>('input[name="wait"]')!;
    fireEvent.change(wait, { target: { value: "2" } });
    expect(await screen.findByText("A card must wait at least 5 minutes between trades.")).toBeTruthy();
    expect((screen.getAllByTestId("arm-trigger").at(-1) as HTMLButtonElement).disabled).toBe(true);
  });
});
