import { describe, expect, it } from "vitest";
import { agentState } from "./agent-state";
import type { Status } from "./types";

const base = (over: Partial<Status["worker"] & object> = {}, paused = false) =>
  ({
    wallet: { paused, balanceHbar: 6, dailyCap: 10, spentToday: 3 },
    worker: { lastTickAt: "", secondsAgo: 2, configured: true, armedCards: 1, agentKey: { state: "ours" }, ...over },
  }) as unknown as Status;

describe("agentState for the summary", () => {
  it("running, with the armed card count", () => expect(agentState(base())).toEqual({ text: "Running · 1 armed card", tone: "ok" }));
  it("connecting before the first status", () => expect(agentState(null).text).toBe("Connecting…"));
  it("a revoked or moved key is shown before paused", () => {
    expect(agentState(base({ agentKey: { state: "revoked" } }, true))).toEqual({ text: "Stopped: key revoked", tone: "bad" });
    expect(agentState(base({ agentKey: { state: "other" } })).tone).toBe("bad");
  });
  it("paused, stale and unconfigured", () => {
    expect(agentState(base({}, true)).text).toBe("Paused");
    expect(agentState(base({ secondsAgo: 90 })).text).toBe("No check-in for 90s");
    expect(agentState(base({ configured: false })).tone).toBe("bad");
  });
});
