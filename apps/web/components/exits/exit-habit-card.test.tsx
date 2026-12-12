// @vitest-environment jsdom
// Acceptance tests, docs/exits/contract.md §9 stage 7 (exit-habit-card): §6 placement (2), the exit plan beside a buy
// habit on the Habits page. Red until stage 7 (HabitCard renders found.exit; ExitPlanCard is built).
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HabitCard } from "@/components/habits/habit-card";
import recorded from "@/components/habits/fixtures/vault-habit.json";
import { ToastProvider } from "@/components/toast";
import type { FoundHabit } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { exitPlanFixture } from "@/test/exit-plan-fixture";
import { fakeWallet } from "@/test/fake-wallet";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

beforeEach(() => {
  api.mockReset();
  w.wallet = fakeWallet();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ byId: {}, bySymbol: {} }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The recorded buy habit (token 0x…120f46, the fixture plan's token), with `exit` as GET /habits sends it (§4.4). */
const buyHabit = (exit: unknown) => ({ ...(recorded.habit as unknown as FoundHabit), card: null, exit }) as FoundHabit;

function show(found: FoundHabit) {
  return render(
    <ToastProvider>
      <HabitCard found={found} state={null} edited={false} onOpen={() => {}} onReject={null} />
    </ToastProvider>,
  );
}

describe("HabitCard and the exit plan (§6 placement 2)", () => {
  it('a buy habit with found.exit shows "…and sell it when…" and one exit plan', () => {
    show(buyHabit(exitPlanFixture()));
    const card = screen.getByTestId("habit-card");
    const exit = within(card).getByTestId("habit-exit");
    expect(within(exit).getByText("…and sell it when…")).toBeTruthy();
    expect(within(card).getAllByTestId("exit-plan")).toHaveLength(1);
    // The plan's leg sentences are the ones core wrote.
    expect(within(exit).getByText(exitPlanFixture().legs[0]!.sentence)).toBeTruthy();
    // Nothing was fetched or posted just by showing it.
    expect(api).not.toHaveBeenCalled();
  });

  it("a sell habit or exit null shows none", () => {
    // The same habit with a plan shows it (so this case is not met by a HabitCard that never shows a plan).
    show(buyHabit(exitPlanFixture()));
    expect(screen.getAllByTestId("exit-plan")).toHaveLength(1);
    cleanup();
    const sell = { ...buyHabit(exitPlanFixture()), habit: { ...(recorded.habit as unknown as FoundHabit).habit, side: "sell" as const } };
    show(sell);
    expect(screen.queryByTestId("habit-exit")).toBeNull();
    expect(screen.queryByTestId("exit-plan")).toBeNull();
    cleanup();
    // Another account's habits (and a readExits failure) come with exit null.
    show(buyHabit(null));
    expect(screen.queryByTestId("habit-exit")).toBeNull();
    expect(screen.queryByTestId("exit-plan")).toBeNull();
    expect(screen.getByTestId("habit-card")).toBeTruthy();
  });
});
