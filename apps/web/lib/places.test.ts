import { describe, expect, it } from "vitest";
import { ALL_PLACES, PLACES, placeIndex } from "./places";

describe("places", () => {
  it("has no Chat tab: chat is a popover", () => {
    expect(PLACES.map((p) => p.label)).toEqual(["Dashboard", "Habits", "Agent", "Approvals", "Charter"]);
    expect(PLACES.filter((p) => !p.advanced).map((p) => p.label)).toEqual(["Dashboard", "Habits", "Approvals", "Charter"]);
  });

  it("reads an old /chat link as the Dashboard, and finds nested paths", () => {
    expect(ALL_PLACES[placeIndex("/chat")]?.href).toBe("/dashboard");
    expect(ALL_PLACES[placeIndex("/habits/abc")]?.href).toBe("/habits");
    expect(placeIndex("/nowhere")).toBe(-1);
  });
});
