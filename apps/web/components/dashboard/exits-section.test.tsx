// @vitest-environment jsdom
// Acceptance tests, docs/exits/contract.md §9 stage 7 (exits-section): §6 placement (1) and the exit card pencil.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import type { CardRow, SuggestionsResponse } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { EXIT_TOKEN, exitPlanFixture } from "@/test/exit-plan-fixture";
import { fakeWallet } from "@/test/fake-wallet";
import { SuggestionsTile } from "./suggestions-tile";
import { CardsTile } from "./your-cards";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const empty: SuggestionsResponse = { suggestions: [], lastRunAt: "2026-12-06T06:00:00.000Z" };
const exitsCalls = () => api.mock.calls.filter(([p]) => p === "/exits");

describe("When to sell on the Suggestions tile", () => {
  it("When to sell section loads /exits, hidden with 0 plans, kept on a failed refetch", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    let exits: unknown = { plans: [exitPlanFixture()], none: [], computedAt: "2026-12-13T00:00:00.000Z" };
    api.mockImplementation(async (path: string) => {
      if (path === "/exits") {
        if (exits instanceof Error) throw exits;
        return exits;
      }
      if (path === "/coach") return { findings: [] };
      return {};
    });
    render(
      <ToastProvider>
        <SuggestionsTile data={empty} refresh={() => {}} />
      </ToastProvider>,
    );
    const section = await screen.findByTestId("exits");
    expect(within(section).getByText("When to sell")).toBeTruthy();
    expect(within(section).getAllByTestId("exit-plan")).toHaveLength(1);
    expect(exitsCalls()).toHaveLength(1);

    // A failed refetch leaves the section as it was.
    exits = new Error("The request failed (HTTP 500).");
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(exitsCalls()).toHaveLength(2));
    expect(screen.getByTestId("exits")).toBeTruthy();
    expect(screen.getAllByTestId("exit-plan")).toHaveLength(1);

    // 0 plans: the section is hidden.
    exits = { plans: [], none: [], computedAt: "2026-12-13T00:01:00.000Z" };
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(exitsCalls()).toHaveLength(3));
    await waitFor(() => expect(screen.queryByTestId("exits")).toBeNull());
  });

  it("the section sits below Fix this and above the suggestion rows", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/exits") return { plans: [exitPlanFixture()], none: [], computedAt: "2026-12-13T00:00:00.000Z" };
      if (path === "/coach") return { findings: [] };
      return {};
    });
    render(
      <ToastProvider>
        <SuggestionsTile data={empty} refresh={() => {}} />
      </ToastProvider>,
    );
    const section = await screen.findByTestId("exits");
    const rows = screen.queryAllByTestId("suggestion");
    for (const row of rows) expect(section.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("an exit card in Your cards", () => {
  it("exit card pencil opens EditTray mode exit and posts costChangePct", async () => {
    api.mockResolvedValue({ card: {} });
    const refresh = vi.fn();
    const exitCard = {
      id: "c7",
      status: "armed",
      sentence: "When tAAPL sells for 6% or more below your average buy price, sell 25% of the tAAPL held, at most once every 5 minutes, once each time the price crosses that line.",
      tokenSymbol: "tAAPL",
      conditions: { costChangePct: -6, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: EXIT_TOKEN, sellPct: 25 },
      exit: { leg: "stop_loss" },
      statusNote: null,
    } as unknown as CardRow;
    render(<CardsTile cards={[exitCard]} refresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: `Edit card: ${exitCard.sentence}` }));
    const line = (await screen.findByLabelText(/Sell when it is/)) as HTMLInputElement;
    expect(line.value).toBe("6");
    expect(screen.getByText("% below what you paid")).toBeTruthy();
    expect(screen.queryByText(/in \d+ min/)).toBeNull();
    const share = screen.getByLabelText(/Share of your tAAPL to sell/) as HTMLInputElement;
    expect(share.value).toBe("25");
    expect(screen.getByLabelText(/Then wait at least/)).toBeTruthy();
    fireEvent.change(line, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/cards/c7/edit", "POST", expect.objectContaining({ sizeAmount: 25, minMinutesSinceLastTrade: 5 })));
    const body = api.mock.calls.find(([p]) => p === "/cards/c7/edit")![2] as Record<string, unknown>;
    expect(Math.abs(body.costChangePct as number)).toBe(8);
    expect(body.priceChangePct).toBeUndefined();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("an edit 409 with pastLine shows its error and Sell now and save posts the same body with confirmSellNow", async () => {
    const msg = "tAAPL is already 7.5% below what you paid: with this line the stop loss sells 25% at once. Tap Sell now and save to go ahead.";
    const edits: Record<string, unknown>[] = [];
    api.mockImplementation(async (path: string, _method?: string, body?: unknown) => {
      if (path === "/cards/c9/edit") {
        edits.push(body as Record<string, unknown>);
        if (edits.length === 1) throw Object.assign(new Error(msg), { status: 409, body: { error: msg, pastLine: "stop_loss" } });
        return { card: {} };
      }
      return {};
    });
    const refresh = vi.fn();
    const sl = {
      id: "c9",
      status: "armed",
      sentence: "stop loss card",
      tokenSymbol: "tAAPL",
      conditions: { costChangePct: -9, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: EXIT_TOKEN, sellPct: 25 },
      exit: { leg: "stop_loss" },
      statusNote: null,
    } as unknown as CardRow;
    render(<CardsTile cards={[sl]} refresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: `Edit card: ${sl.sentence}` }));
    fireEvent.change(await screen.findByLabelText(/Sell when it is/), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Sell now and save" }));
    await waitFor(() => expect(edits).toHaveLength(2));
    const { confirmSellNow, ...rest } = edits[1]!;
    expect(confirmSellNow).toBe(true);
    expect(rest).toEqual(edits[0]);
    expect(edits[0]).not.toHaveProperty("confirmSellNow");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("turning a paused exit card on: a 409 with pastLine shows Sell now and arm, which sends confirmSellNow", async () => {
    const msg = "tAAPL is already 7.5% below what you paid: arming the stop loss sells 25% at once. Tap Sell now and arm to go ahead.";
    const sent: unknown[] = [];
    api.mockImplementation(async (path: string, _method?: string, body?: unknown) => {
      if (path === "/cards/c10/status") {
        sent.push(body);
        if (sent.length === 1) throw Object.assign(new Error(msg), { status: 409, body: { error: msg, pastLine: "stop_loss" } });
        return { card: {} };
      }
      return {};
    });
    const sl = {
      id: "c10",
      status: "paused",
      sentence: "paused stop loss card",
      tokenSymbol: "tAAPL",
      conditions: { costChangePct: -6, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: EXIT_TOKEN, sellPct: 25 },
      exit: { leg: "stop_loss" },
      statusNote: null,
    } as unknown as CardRow;
    render(<CardsTile cards={[sl]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("switch", { name: `${sl.sentence} is paused` }));
    expect(await screen.findByText(msg)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Sell now and arm" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toEqual({ status: "armed" });
    expect(sent[1]).toEqual({ status: "armed", confirmSellNow: true });
  });

  it("a take-profit card's unit says above", async () => {
    const tp = {
      id: "c8",
      status: "armed",
      sentence: "take profit card",
      tokenSymbol: "tAAPL",
      conditions: { costChangePct: 4, minMinutesSinceLastTrade: 5, maxExposurePct: 0 },
      action: { side: "sell", tokenOut: EXIT_TOKEN, sellPct: 25 },
      exit: { leg: "take_profit" },
    } as unknown as CardRow;
    render(<CardsTile cards={[tp]} refresh={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Edit card: ${tp.sentence}` }));
    expect(((await screen.findByLabelText(/Sell when it is/)) as HTMLInputElement).value).toBe("4");
    expect(screen.getByText("% above what you paid")).toBeTruthy();
  });
});
