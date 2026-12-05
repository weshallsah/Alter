import { describe, expect, it } from "vitest";
import { missingEnv } from "./node-env.js";

describe("missingEnv", () => {
  it("names unset and empty variables", () => {
    expect(missingEnv(["A", "B", "C"], { A: "1", B: "" })).toEqual(["B", "C"]);
    expect(missingEnv([], {})).toEqual([]);
  });
});
