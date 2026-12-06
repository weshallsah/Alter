import { describe, expect, it } from "vitest";
import { emptyLine, evidenceLine, shownSuggestions } from "./suggestions";
import type { Suggestion, SuggestionEvidence } from "./types";

const evidence: SuggestionEvidence = {
  fires: 9,
  scored: 8,
  wins: 7,
  winRate: 0.875,
  medianMovePct: 2.4,
  horizonMin: 1440,
  from: "2026-11-06T00:00:00.000Z",
  to: "2026-12-06T00:00:00.000Z",
  pricePoints: 640,
  examples: [],
};
const s = (id: string) => ({ id }) as Suggestion;

describe("evidenceLine", () => {
  it("says how often the rule was right and by how much, per side", () => {
    expect(evidenceLine(evidence, "buy")).toBe("Right 7 of 8 times in 30 days · median 2.4% higher 24 h later");
    expect(evidenceLine(evidence, "sell")).toBe("Right 7 of 8 times in 30 days · median 2.4% lower 24 h later");
  });

  it("never says 0 days", () => {
    expect(evidenceLine({ ...evidence, from: evidence.to }, "buy")).toContain("in 1 day ·");
  });
});

describe("emptyLine", () => {
  it("says Alter has not looked yet, or when it last looked", () => {
    expect(emptyLine(null)).toMatch(/^Alter has not looked yet/);
    expect(emptyLine("2026-12-06T09:00:00Z", Date.parse("2026-12-06T12:00:00Z"))).toBe(
      "Nothing to suggest right now. Alter last looked 3 h ago and found no rule that held up in past prices.",
    );
  });
});

describe("shownSuggestions", () => {
  it("keeps rows the owner is accepting, ahead of the server's list, once each", () => {
    const out = shownSuggestions([s("a"), s("b")], { b: s("b"), c: s("c") }, new Set());
    expect(out.map((x) => x.id)).toEqual(["c", "a", "b"]);
  });

  it("leaves out rows dismissed here", () => {
    expect(shownSuggestions([s("a"), s("b")], { c: s("c") }, new Set(["a", "c"])).map((x) => x.id)).toEqual(["b"]);
  });
});
