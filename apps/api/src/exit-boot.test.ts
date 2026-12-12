// Acceptance tests, docs/exits/contract.md §9 stage 4 (apps/api exit-boot). The api reads @alter/core from dist:
// the TRIGGER_* case is red until stage 4 is built (pnpm --filter @alter/core build).
import { CardInputSchema } from "@alter/core";
import { describe, expect, it } from "vitest";

const T = "0x00000000000000000000000000000000000000aa";
const wait = { minMinutesSinceLastTrade: 5, maxExposurePct: 0 };
const sell = { side: "sell", tokenOut: T, sellPct: 25 };
const messages = (body: unknown) => {
  const r = CardInputSchema.safeParse(body);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("exit-plan boot", () => {
  it("importing routes/habits.ts and routes/cards.ts does not throw", async () => {
    // habits.ts calls CardConditionsSchema.partial() and cards.ts calls CardInputSchema.extend().strict() at import.
    await expect(import("./routes/habits.js")).resolves.toHaveProperty("habitRoutes");
    await expect(import("./routes/cards.js")).resolves.toHaveProperty("cardRoutes");
    await expect(import("./app.js")).resolves.toHaveProperty("buildApp");
  });

  it("CardInputSchema refuses each TRIGGER_* case with its message", () => {
    expect(messages({ sourceText: "x", conditions: { ...wait }, action: sell })).toEqual([
      "A card needs a trigger: a price move within a window, or a line against what you paid.",
    ]);
    expect(messages({ sourceText: "x", conditions: { priceChangePct: 1, windowMin: 30, costChangePct: 4, ...wait }, action: sell })).toEqual([
      "A card has one trigger: a price move within a window, or a line against what you paid, not both.",
    ]);
    expect(messages({ sourceText: "x", conditions: { windowMin: 30, ...wait }, action: sell })).toEqual(["A price-move card needs both the move and the window."]);
    expect(messages({ sourceText: "x", conditions: { costChangePct: -6, ...wait }, action: { tokenOut: T, sizeAmount: 0.001 } })).toEqual([
      "A line against what you paid can only sell.",
    ]);
    expect(messages({ sourceText: "x", conditions: { costChangePct: 4, ...wait }, action: sell })).toEqual([]);
    expect(messages({ sourceText: "x", conditions: { priceChangePct: 1, windowMin: 30, ...wait }, action: sell })).toEqual([]);
  });
});
