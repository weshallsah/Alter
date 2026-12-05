import { describe, expect, it } from "vitest";
import { createPollGate } from "./poll-gate";

describe("poll gate", () => {
  it("drops an older answer that lands after a newer one", () => {
    const g = createPollGate();
    const old = g.start()!;
    const fresh = g.start()!;
    expect(g.finish(fresh)).toBe(true);
    expect(g.finish(old)).toBe(false);
  });

  it("applies answers that land in order", () => {
    const g = createPollGate();
    const a = g.start()!;
    const b = g.start()!;
    expect(g.finish(a)).toBe(true);
    expect(g.finish(b)).toBe(true);
  });

  it("skips a timer tick while a request is out, but not a refresh", () => {
    const g = createPollGate();
    const a = g.start(true)!;
    expect(g.start(true)).toBeNull();
    expect(g.start(false)).not.toBeNull();
    g.finish(a);
  });

  it("ticks again once the request is back", () => {
    const g = createPollGate();
    g.finish(g.start(true)!);
    expect(g.start(true)).not.toBeNull();
  });

  it("drops answers still out after a reset", () => {
    const g = createPollGate();
    const a = g.start()!;
    g.reset();
    expect(g.finish(a)).toBe(false);
    expect(g.start(true)).not.toBeNull();
  });
});
