import { describe, expect, it } from "vitest";
import { APPROVAL_LIFE_MS, BASE_TOKEN, CARD_MIN_SIZE_ETH, errorCategory } from "./index.js";

describe("Base constants", () => {
  it("uses ETH, a 30 minute approval life and a 0.00005 ETH card floor", () => {
    expect(BASE_TOKEN).toBe("ETH");
    expect(APPROVAL_LIFE_MS).toBe(30 * 60_000);
    expect(CARD_MIN_SIZE_ETH).toBe(0.00005);
  });
  it("sorts worker errors into rpc, swap and other", () => {
    expect(errorCategory("fetch failed")).toBe("rpc");
    expect(errorCategory("HTTP 429 from the node")).toBe("rpc");
    expect(errorCategory("execution reverted: OverDailyCap")).toBe("swap");
    expect(errorCategory("something odd")).toBe("other");
  });
});
