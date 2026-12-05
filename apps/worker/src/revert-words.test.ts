import { describe, expect, it } from "vitest";
import { revertWords } from "./revert-words.js";

describe("revertWords", () => {
  it("names a revoked agent key in plain words", () => {
    expect(revertWords("NotAgent()", "CONTRACT_REVERT_EXECUTED")).toBe("Your vault refused it: Alter's agent no longer holds its key.");
  });
  it("reads errors with arguments", () => {
    expect(revertWords("OverDailyCap(100, 200, 300)", "CONTRACT_REVERT_EXECUTED")).toContain("daily cap");
  });
  it("falls back to the raw reason or status", () => {
    expect(revertWords(undefined, "INSUFFICIENT_GAS")).toBe("Your vault refused it on-chain (INSUFFICIENT_GAS).");
    expect(revertWords("Weird()", "X")).toBe("Your vault refused it on-chain (Weird()).");
  });
});
