import { describe, expect, it } from "vitest";
import { errorMessage, fmt, timeAgo } from "./client";

describe("dashboard helpers", () => {
  it("shows the API's own message", () => {
    expect(errorMessage(502, { error: "Pause failed on-chain: NotOwner()" })).toBe("Pause failed on-chain: NotOwner()");
  });
  it("turns validation issues into one readable line", () => {
    const body = { error: "validation_error", issues: [{ path: ["maxTradeAmount"], message: "Too small" }] };
    expect(errorMessage(400, body)).toBe("maxTradeAmount: Too small");
  });
  it("falls back to the status code", () => {
    expect(errorMessage(500, null)).toBe("The request failed (HTTP 500).");
  });
  it("formats amounts without float noise", () => {
    expect(fmt(2)).toBe("2");
    expect(fmt(10.94010523, 2)).toBe("10.94");
    expect(fmt(null)).toBe("–");
  });
  it("formats ages", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(timeAgo("2026-12-05T11:59:30Z", now)).toBe("30s ago");
    expect(timeAgo("2026-12-05T11:53:00Z", now)).toBe("7 min ago");
    expect(timeAgo("2026-12-05T09:00:00Z", now)).toBe("3 h ago");
  });
});
