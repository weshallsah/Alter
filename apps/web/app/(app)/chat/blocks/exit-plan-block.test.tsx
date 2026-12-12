// @vitest-environment jsdom
// Acceptance tests, docs/exits/contract.md §9 stage 7 (exit-plan-block): §6 placement (3), the chat block.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { Wallet } from "@/lib/wallet";
import { EXIT_TOKEN, exitPlanFixture } from "@/test/exit-plan-fixture";
import { fakeWallet } from "@/test/fake-wallet";
import { blockFromPayload, blockNote } from "../chat-lib";
import { ExitPlanBlock } from "./exit-plan-block";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client", async (orig) => ({ ...(await orig<object>()), api }));
const w = vi.hoisted(() => ({ wallet: null as unknown as Wallet }));
vi.mock("@/lib/wallet", async (orig) => ({ ...(await orig<object>()), useWallet: () => w.wallet }));

const TSLA = "0x0000000000000000000000000000000000b0b000";
const tsla = () => ({ ...exitPlanFixture({ legs: ["take_profit"] }), tokenId: TSLA, tokenSymbol: "tTSLA" });

beforeEach(() => {
  api.mockReset();
  w.wallet = fakeWallet();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ byId: {}, bySymbol: {} }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("exit_plan chat block", () => {
  it("exit_plan payload renders ExitPlanCard per plan", () => {
    const plans = [exitPlanFixture(), tsla()];
    const block = blockFromPayload({ kind: "exit_plan", plans } as never, "b1") as never as { type: string; id: string; plans: unknown[] };
    expect(block).toEqual({ type: "exit_plan", id: "b1", plans });
    render(
      <ToastProvider>
        <ExitPlanBlock block={block as never} update={() => {}} />
      </ToastProvider>,
    );
    const cards = screen.getAllByTestId("exit-plan");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText(plans[0]!.legs[0]!.sentence)).toBeTruthy();
    expect(within(cards[1]!).getByRole("button", { name: "Arm take profit only" })).toBeTruthy();
  });

  it("a plan marked done shows its line", () => {
    render(
      <ToastProvider>
        <ExitPlanBlock block={{ type: "exit_plan", id: "b1", plans: [exitPlanFixture() as never], done: { [EXIT_TOKEN]: "dismissed" } }} update={() => {}} />
      </ToastProvider>,
    );
    expect(screen.getByText("Hidden until you buy tAAPL again. Nothing was traded.")).toBeTruthy();
  });

  it("blockNote text", () => {
    const plan = exitPlanFixture();
    const note = blockNote({ type: "exit_plan", id: "b1", plans: [plan, tsla()], done: { [EXIT_TOKEN]: "armed", [TSLA]: "dismissed" } } as never);
    expect(note.startsWith("(Showed the exit plan for tAAPL, tTSLA: ")).toBe(true);
    for (const l of [...plan.legs, ...tsla().legs]) expect(note).toContain(l.sentence);
    expect(note).toMatch(/The owner armed tAAPL\./);
    expect(note).toMatch(/Dismissed tTSLA\.\)$/);
    const none = blockNote({ type: "exit_plan", id: "b2", plans: [plan] } as never);
    expect(none).not.toMatch(/The owner armed/);
    expect(none.endsWith(")")).toBe(true);
  });
});
