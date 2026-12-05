import { describe, expect, it } from "vitest";
import { checkCall } from "./check-call";
import { contractExecuteTx } from "./transactions";

const pause = { contractId: "0.0.7001", fn: "setPaused", args: [true], gas: 100_000, label: "Pause" };

describe("checkCall", () => {
  it("passes a valid call on the vault", () => {
    expect(checkCall(pause, "0.0.7001")).toEqual(pause);
  });

  it("refuses a call on another contract", () => {
    expect(() => checkCall({ ...pause, contractId: "0.0.666" }, "0.0.7001")).toThrow("This call is for 0.0.666, not your vault 0.0.7001, so it wasn't signed.");
  });

  it("refuses when there is no vault to compare with", () => {
    expect(() => checkCall(pause, null)).toThrow(/vault isn't ready/);
  });

  it("refuses calls outside the schema: unknown functions, bad gas, extra shapes", () => {
    expect(() => checkCall({ ...pause, fn: "ownerSwap" }, "0.0.7001")).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, gas: -1 }, "0.0.7001")).toThrow(/can't show you plainly/);
    expect(() => checkCall({ ...pause, args: [{ evil: 1 }] }, "0.0.7001")).toThrow(/can't show you plainly/);
  });

  it("guards the transaction builder too", () => {
    expect(() => contractExecuteTx({ ...pause, contractId: "0.0.666" }, "0.0.7001")).toThrow(/not your vault/);
    expect(contractExecuteTx(pause, "0.0.7001").contractId?.toString()).toBe("0.0.7001");
  });
});
