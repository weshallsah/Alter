import { describe, expect, it } from "vitest";
import { avatarSrc } from "@/components/avatar";
import { formatUsd } from "./money";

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

describe("avatarSrc", () => {
  it("is stable per account and one of the eleven", () => {
    const a = avatarSrc("0x7425312000000000000000000000000000000001");
    expect(avatarSrc(" 0x7425312000000000000000000000000000000001 ")).toBe(a);
    expect(a).toMatch(/^\/avatars\/u(0\d|10)\.webp$/);
  });
});
