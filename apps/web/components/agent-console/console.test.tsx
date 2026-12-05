// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentStream } from "@/lib/agent-events";
import { CardsTable } from "./cards-table";
import { DecisionMix } from "./decision-mix";
import { ErrorsPanel } from "./errors-panel";
import { ev, SAUCE } from "./fixtures";
import { filterTicks, groupTicks, triggerLine } from "./model";
import { PricePanel } from "./price-panel";
import { TickTimeline } from "./tick-timeline";
import { LiveTrace, MAX_ROWS } from "./trace";

const vault = vi.hoisted(() => ({ checked: true, signedIn: false }));
vi.mock("@/lib/vault-state", () => ({ useVaultState: () => vault }));
vi.mock("@/components/connect-tray", () => ({ ConnectTray: () => <button type="button">Connect</button> }));

afterEach(cleanup);

const stream = (over: Partial<AgentStream> = {}): AgentStream => ({
  events: [],
  state: "live",
  via: "stream",
  loaded: true,
  error: null,
  lastSeenAt: null,
  loadOlder: async () => {},
  loadingOlder: false,
  hasOlder: false,
  ...over,
});

describe("the console's gates", () => {
  it("asks you to sign in when signed out", async () => {
    const { AgentConsole } = await import("./console");
    render(<AgentConsole />);
    expect(screen.getByText("Sign in to see your agent.")).toBeTruthy();
  });

  it("offers to turn on Advanced when it is off", async () => {
    vault.signedIn = true;
    const { AgentConsole } = await import("./console");
    render(<AgentConsole />);
    expect(screen.getByRole("button", { name: "Turn on Advanced" })).toBeTruthy();
    vault.signedIn = false;
  });
});

describe("empty states", () => {
  it("each panel says what will appear", () => {
    render(
      <>
        <TickTimeline index={0} tickEnds={[]} buffer={[]} loading={false} />
        <LiveTrace index={0} stream={stream()} ctx={{}} />
        <DecisionMix index={0} events={[]} range="1h" loading={false} error={null} />
        <PricePanel index={0} events={[]} cards={[]} symbols={{}} range="1h" loading={false} />
        <ErrorsPanel index={0} counts={{ mirror: 0, hcs: 0, swap: 0, other: 0 }} events={[]} ctx={{}} range="1h" loading={false} />
        <CardsTable index={0} cards={[]} rows={[]} symbols={{}} error={null} />
      </>,
    );
    expect(screen.getByText("No ticks yet: the agent checks every 5 s.")).toBeTruthy();
    expect(screen.getByText(/No ticks yet: the agent checks every 5 s. Each check/)).toBeTruthy();
    expect(screen.getByText(/No decisions yet/)).toBeTruthy();
    expect(screen.getByText(/No prices read yet/)).toBeTruthy();
    expect(screen.getByText(/No errors in the recent steps/)).toBeTruthy();
    expect(screen.getByText(/No cards yet/)).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    render(
      <>
        <TickTimeline index={0} tickEnds={[]} buffer={[]} loading />
        <LiveTrace index={0} stream={stream({ loaded: false })} ctx={{}} />
        <CardsTable index={0} cards={null} rows={null} symbols={{}} error={null} />
      </>,
    );
    expect(screen.getAllByRole("status").map((s) => s.getAttribute("aria-label"))).toEqual(["Loading ticks", "Loading the trace", "Loading cards"]);
  });
});

describe("error states", () => {
  it("says why a panel could not load", () => {
    render(
      <>
        <LiveTrace index={0} stream={stream({ error: "The API is not reachable. Is it running?" })} ctx={{}} />
        <DecisionMix index={0} events={[]} range="1h" loading={false} error="HTTP 500" />
        <CardsTable index={0} cards={null} rows={null} symbols={{}} error="not signed in" />
      </>,
    );
    expect(screen.getByText(/The trace could not load: The API is not reachable/)).toBeTruthy();
    expect(screen.getByText("Decisions could not load: HTTP 500")).toBeTruthy();
    expect(screen.getByText("The cards could not load: not signed in")).toBeTruthy();
  });

  it("lists the latest failed steps", () => {
    const fail = ev(5, "swap_sent", { intentId: "i", txId: null, txStatus: null, amountHbar: 1, error: "slippage", category: "swap" }, { status: "fail" });
    render(<ErrorsPanel index={0} counts={{ mirror: 2, hcs: 0, swap: 1, other: 0 }} events={[ev(4, "lock", { acquired: true }), fail]} ctx={{}} range="1h" loading={false} />);
    expect(screen.getByText("Swap failed: slippage")).toBeTruthy();
    expect(screen.getByText("3 in 1h")).toBeTruthy();
  });
});

describe("the trace", () => {
  const tick = (n: number, extra: ReturnType<typeof ev>[] = []) => {
    const t = { tickId: `tick-${String(n).padStart(4, "0")}-0000-4000-8000-000000000000`, scope: "global" as const, vault: null };
    const base = n * 10;
    return [
      ev(base, "tick_start", {}, t),
      ev(base + 1, "lock", { acquired: true }, t),
      ...extra.map((e, i) => ({ ...e, id: base + 2 + i, tickId: t.tickId })),
      ev(base + 9, "tick_end", { vaultsRead: 1, cardsEvaluated: 1, triggers: 0, decisions: 0, durationMs: 300, error: null }, t),
    ];
  };

  it("groups by tick in step order, filters, and shows errors only", () => {
    const failRead = ev(0, "price_read", { tokenId: SAUCE, category: "mirror" }, { status: "fail" });
    const events = [...tick(1), ...tick(2, [failRead])].reverse();
    const ticks = groupTicks(events);
    expect(ticks.map((t) => t.tickId.slice(0, 9))).toEqual(["tick-0002", "tick-0001"]);
    expect(ticks[0]!.steps.map((s) => s.kind)).toEqual(["tick_start", "lock", "price_read", "tick_end"]);
    expect(filterTicks(ticks, new Set(), true).map((t) => t.steps.length)).toEqual([1]);
    expect(filterTicks(ticks, new Set(["tick"]), false)).toHaveLength(1);
  });

  it(`renders at most ${MAX_ROWS} rows however many ticks it holds`, () => {
    const events = Array.from({ length: 400 }, (_, i) => tick(i + 1)).flat();
    render(<LiveTrace index={0} stream={stream({ events })} ctx={{}} />);
    const rows = document.querySelectorAll("li").length;
    expect(rows).toBeLessThanOrEqual(MAX_ROWS + 4);
    expect(screen.getByText(/Showing the newest/)).toBeTruthy();
  });

  it("pauses and resumes", () => {
    const s = stream({ events: tick(1) });
    const { rerender } = render(<LiveTrace index={0} stream={s} ctx={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    rerender(<LiveTrace index={0} stream={{ ...s, events: [...tick(2), ...tick(1)] }} ctx={{}} />);
    expect(screen.getByText("3 new steps since you paused.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Resume" })[0]!);
    expect(screen.queryByText(/since you paused/)).toBeNull();
  });
});

describe("triggerLine", () => {
  it("moves the oldest price inside the window by the threshold", () => {
    const series = { tokenId: SAUCE, symbol: "SAUCE", points: [0, 60, 120, 180, 240].map((s, i) => ({ t: s * 1000, price: [1, 1.1, 1, 0.98, 0.97][i]! })) };
    expect(triggerLine(series, { thresholdPct: -1, windowMin: 3 })!.price).toBeCloseTo(1.1 * 0.99);
    expect(triggerLine(series, null)).toBeNull();
  });
});
