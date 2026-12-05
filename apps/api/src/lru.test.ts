import { describe, expect, it } from "vitest";
import { BoundedCache } from "./lru.js";

describe("BoundedCache", () => {
  it("keeps at most max entries and drops the least recently used", () => {
    const c = new BoundedCache<string, number>(2);
    c.set("a", 1);
    c.set("b", 2);
    expect(c.get("a")).toBe(1);
    c.set("c", 3);
    expect(c.size).toBe(2);
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBe(1);
    expect(c.get("c")).toBe(3);
  });
});
