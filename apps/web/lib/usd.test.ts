import { afterEach, describe, expect, it, vi } from "vitest";
import { avatarSrc } from "@/components/avatar";
import { fetchUsdRate, formatUsd } from "./usd";

describe("formatUsd", () => {
  it("shows cents, sub-cent and large values", () => {
    expect(formatUsd(12.084)).toBe("$12.08");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(12087.11)).toBe("$12,087");
    expect(formatUsd(-0.99)).toBe("-$0.99");
    expect(formatUsd(1.2, { sign: true })).toBe("+$1.20");
  });
});

describe("fetchUsdRate", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reads cent_equivalent over hbar_equivalent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ current_rate: { cent_equivalent: 127439, hbar_equivalent: 30000 } }))));
    expect(await fetchUsdRate()).toBeCloseTo(0.04248, 5);
  });
});

describe("avatarSrc", () => {
  it("is stable per account and one of the eleven", () => {
    const a = avatarSrc("0.0.7425312");
    expect(avatarSrc(" 0.0.7425312 ")).toBe(a);
    expect(a).toMatch(/^\/avatars\/u(0\d|10)\.webp$/);
  });
});
