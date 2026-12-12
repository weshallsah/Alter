// Acceptance tests, docs/exits/contract.md §9 stage 7 (exit-wording): the 3 exact strings of §6 "Wording", and the
// card equality that must tell cost cards apart. These files are the owner's (uncommitted at stage 3), so the test
// reads their source text instead of rendering them with their many dependencies.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");

describe("exit-plan wording", () => {
  it("account bar wording", () => {
    const s = src("components/habits/account-bar.tsx");
    expect(s).toContain(
      "Alter reads the trades this wallet and its vault made on Base Sepolia and finds the buys and sells it repeats. For each stock you hold, it also suggests when to sell. Nothing is signed.",
    );
    expect(s).not.toContain("finds the buys it repeats. Nothing is signed.");
  });

  it("habits block sub", () => {
    const s = src("app/(app)/chat/blocks/habits-block.tsx");
    expect(s).toContain('sub="Alter looks for a stock bought at least 5 times after a drop of 0.2% or more, or sold as often after a rise."');
  });

  it("habits empty line", () => {
    const s = src("components/habits/habits-place.tsx");
    expect(s).toContain(
      "Alter looks for a stock bought at least 5 times after a drop of 0.2% or more, or sold as often after a rise. None was, so there is no habit card yet. Each stock you hold still gets a plan for when to sell, under Suggested by Alter on your dashboard.",
    );
  });

  it("make-card tile and habits-place keep cost cards (equality includes costChangePct)", () => {
    const place = src("components/habits/habits-place.tsx");
    const same = /function sameConditions\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(place)?.[1] ?? "";
    expect(same).toContain("costChangePct");
    const tile = src("components/habits/make-card-tile.tsx");
    const filter = /const same = \(cards \?\? \[\]\)\.filter\(([\s\S]*?)\);/.exec(tile)?.[1] ?? "";
    // Either the equality compares costChangePct, or the tile leaves cost cards out before comparing.
    expect(/costChangePct|isCostCard/.test(filter) || /isCostCard/.test(tile)).toBe(true);
  });
});
