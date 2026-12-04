import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseIntervalMs, startLoop } from "./loop.js";

describe("worker loop", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("ticks on the interval and stops cleanly", async () => {
    const tick = vi.fn();
    const loop = startLoop(tick, 1000);

    await vi.advanceTimersByTimeAsync(3000);
    expect(tick).toHaveBeenCalledTimes(3);

    await loop.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("keeps ticking after a tick throws", async () => {
    const onError = vi.fn();
    const tick = vi.fn().mockRejectedValueOnce(new Error("boom"));
    const loop = startLoop(tick, 1000, onError);

    await vi.advanceTimersByTimeAsync(2000);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(tick).toHaveBeenCalledTimes(2);
    await loop.stop();
  });

  it("falls back to the default on a bad interval", () => {
    expect(parseIntervalMs("2500")).toBe(2500);
    expect(parseIntervalMs(undefined)).toBe(5000);
    expect(parseIntervalMs("abc")).toBe(5000);
    expect(parseIntervalMs("0")).toBe(5000);
  });
});
