import { describe, expect, it } from "vitest";
import {
  BASE_PRICE,
  TOKEN_A,
  TOKEN_B,
  at,
  clearHabit,
  dipHistory,
  fourDipBuys,
  merge,
  mixedHistory,
  noHabitHistory,
  sell,
  slowDipHistory,
} from "./__fixtures__/histories.js";
import {
  CardInputSchema,
  HabitSchema,
  canonicalJson,
  extractHabits,
  habitEvidenceHashInput,
  habitSentence,
  habitSentenceVariants,
  habitToCard,
  sentenceUsesOnlyHabitNumbers,
  windowPrices,
  type Habit,
} from "./index.js";

const clear = clearHabit();
const habitsOf = (h: { trades: typeof clear.trades; prices: typeof clear.prices }, token = TOKEN_A) =>
  extractHabits(h.trades, { [token]: h.prices });
const clearHabitFound = (): Habit => habitsOf(clear)[0]!;

describe("windowPrices", () => {
  const series = [
    { at: at(0), price: 10 },
    { at: at(4), price: 9 },
    { at: at(5), price: 9.5 },
  ];
  it("carries the last earlier price forward to the window start", () => {
    expect(windowPrices(series, at(5), 2)).toEqual([
      { at: at(3), price: 10 },
      { at: at(4), price: 9 },
      { at: at(5), price: 9.5 },
    ]);
  });
  it("leaves out points at the end time when not inclusive", () => {
    expect(windowPrices(series, at(5), 2, { inclusive: false })).toEqual([
      { at: at(3), price: 10 },
      { at: at(4), price: 9 },
    ]);
  });
  it("adds no carried point when a point sits on the window start or nothing is earlier", () => {
    expect(windowPrices(series, at(5), 1)).toEqual([series[1], series[2]]);
    expect(windowPrices(series, at(1), 5)).toEqual([series[0]]);
  });
  it("gives only the carried price when nobody swapped in the window", () => {
    expect(windowPrices(series, at(3), 1)).toEqual([{ at: at(2), price: 10 }]);
  });
  it("takes the series in any order and the time as a number", () => {
    expect(windowPrices([...series].reverse(), Date.parse(at(5)), 2)).toEqual(windowPrices(series, at(5), 2));
  });
});

describe("extractHabits", () => {
  it("finds the one clear habit with its medians, window and evidence", () => {
    const habits = habitsOf(clear);
    expect(habits).toEqual([
      {
        token: TOKEN_A,
        medianDipPct: -0.6,
        medianSize: 2,
        medianGapMin: 4,
        count: 12,
        periodDays: 0.0306, // 44 minutes
        evidenceTxIds: clear.trades.map((t) => t.txId),
        windowMin: 1, // every window shows all 12 dips; the tie goes to the shortest
      },
    ]);
    expect(HabitSchema.safeParse(habits[0]).success).toBe(true);
  });

  it("finds nothing when no buy follows a dip", () => {
    const h = noHabitHistory();
    expect(h.trades).toHaveLength(10);
    expect(habitsOf(h, TOKEN_B)).toEqual([]);
  });

  it("finds nothing with 4 dip buys, below the minimum of 5", () => {
    expect(fourDipBuys().trades).toHaveLength(4);
    expect(habitsOf(fourDipBuys())).toEqual([]);
    expect(extractHabits(fourDipBuys().trades, { [TOKEN_A]: fourDipBuys().prices }, { minTrades: 4 })).toHaveLength(1);
  });

  it("counts only the dip buys as evidence when other buys are mixed in", () => {
    const mixed = mixedHistory();
    expect(mixed.trades).toHaveLength(15);
    const [habit, ...rest] = habitsOf(mixed);
    expect(rest).toEqual([]);
    expect(habit).toEqual(clearHabitFound());
  });

  it("handles two tokens: a habit for one, none for the other", () => {
    const other = noHabitHistory(TOKEN_B);
    const habits = extractHabits([...other.trades, ...clear.trades], { [TOKEN_B]: other.prices, [TOKEN_A]: clear.prices });
    expect(habits).toEqual([clearHabitFound()]);
  });

  it("gives no habit for a token with no price series", () => {
    expect(extractHabits(clear.trades, {})).toEqual([]);
  });

  it("does not depend on input order", () => {
    const mixed = mixedHistory();
    const shuffle = <T>(xs: T[]) => xs.map((x, i) => [(i * 7919) % 31, i, x] as const).sort((a, b) => a[0] - b[0] || b[1] - a[1]).map((x) => x[2]);
    const a = extractHabits(mixed.trades, { [TOKEN_A]: mixed.prices });
    const b = extractHabits(shuffle(mixed.trades), { [TOKEN_A]: shuffle(mixed.prices) });
    const c = extractHabits([...mixed.trades].reverse(), { [TOKEN_A]: [...mixed.prices].reverse() });
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it("picks a longer window when the dip builds up slowly", () => {
    const [habit] = habitsOf(slowDipHistory());
    // 1 minute sees only the last 0.15% step (no dip); 5, 15, 60 and 240 all see 0.45%: the shortest wins.
    expect(habit).toMatchObject({ windowMin: 5, medianDipPct: -0.45, count: 6, medianGapMin: 20 });
  });

  // The edge where a dip, the owner's buy and the other trader's recovery
  // share one window. The change is measured as the live card measures it:
  // oldest price in the window to the newest. With 4-minute cycles a 3-minute
  // window starts between the previous buy and its recovery, so its oldest
  // price is the previous dip (plus the buy's small lift), not the base, and
  // the new dip reads as about 0%. Only the very first buy shows a dip. The
  // window is then not chosen, and a card with that window would not fire
  // either (see the replay test), so habit and card stay in agreement.
  it("a window that starts inside the previous dip does not see the next one", () => {
    expect(extractHabits(clear.trades, { [TOKEN_A]: clear.prices }, { windowsMin: [3], minTrades: 1 })[0]).toMatchObject({ count: 1 });
    expect(extractHabits(clear.trades, { [TOKEN_A]: clear.prices }, { windowsMin: [3] })).toEqual([]);
    expect(extractHabits(clear.trades, { [TOKEN_A]: clear.prices }, { windowsMin: [3, 1] })[0]).toMatchObject({ windowMin: 1, count: 12 });
  });

  it("ignores the price move made by the buy itself", () => {
    // Without the "just before the buy" rule the buy's own lift would be the newest price.
    const h = dipHistory({ drops: [0.21, 0.21, 0.21, 0.21, 0.21] });
    expect(habitsOf(h)[0]).toMatchObject({ count: 5, medianDipPct: -0.21 });
  });

  describe("take profit", () => {
    const buys = dipHistory({ drops: [0.5, 0.7, 0.5, 0.7, 0.5, 0.7] });
    const p1 = BASE_PRICE * 0.995;
    const p2 = BASE_PRICE * 0.993;
    const lot1 = 2 / p1;
    const lot2 = 2 / p2;
    const basis34 = 4 / (lot1 + lot2);
    const sells = [
      sell(TOKEN_A, 40, lot1, p1 * 1.04), // closes buy 1: +4%
      sell(TOKEN_A, 41, lot2, p2 * 1.02), // closes buy 2: +2%
      sell(TOKEN_A, 42, lot1 + lot2, basis34 * 1.05), // closes buys 3 and 4: +5% on their average cost
    ];
    const withSells = (n: number) => extractHabits([...sells.slice(0, n), ...buys.trades], { [TOKEN_A]: buys.prices })[0]!;

    it("is the median gain of sells matched first-in-first-out", () => {
      // Last-in-first-out or an average cost over all six buys would give other numbers.
      expect(withSells(3).takeProfitPct).toBe(4);
      expect(withSells(3)).toMatchObject({ count: 6, medianDipPct: -0.6 });
    });
    it("is left out with fewer than 3 matched sells", () => {
      expect(withSells(2)).not.toHaveProperty("takeProfitPct");
      expect(withSells(0)).not.toHaveProperty("takeProfitPct");
    });
    it("does not count sells of tokens that were never bought here", () => {
      const early = [sell(TOKEN_A, -20, 50, p1), ...sells.slice(0, 2)];
      expect(extractHabits([...early, ...buys.trades], { [TOKEN_A]: buys.prices })[0]).not.toHaveProperty("takeProfitPct");
    });
    it("splits one buy across two sells", () => {
      const halves = [sell(TOKEN_A, 40, lot1 / 2, p1 * 1.01), sell(TOKEN_A, 41, lot1 / 2, p1 * 1.03), sell(TOKEN_A, 42, lot2, p2 * 1.02)];
      expect(extractHabits([...halves, ...buys.trades], { [TOKEN_A]: buys.prices })[0]!.takeProfitPct).toBe(2);
    });
    it("is left out when the median sell was below the buy price", () => {
      const low = [0.99, 0.98, 1.01].map((f, i) => sell(TOKEN_A, 40 + i, i % 2 ? lot2 : lot1, (i % 2 ? p2 : p1) * f));
      expect(extractHabits([...low, ...buys.trades], { [TOKEN_A]: buys.prices })[0]).not.toHaveProperty("takeProfitPct");
    });
  });
});

describe("habitToCard", () => {
  it("drafts a card that passes CardInputSchema with the trigger at 0.8 x the median dip", () => {
    const habit = clearHabitFound();
    const card = habitToCard(habit);
    expect(CardInputSchema.safeParse(card).success).toBe(true);
    expect(card).toEqual({
      sourceText: habitSentence(habit),
      conditions: { priceChangePct: -0.48, windowMin: 1, minMinutesSinceLastTrade: 5, maxExposurePct: 50 },
      action: { tokenOut: TOKEN_A, sizeAmount: 2 },
    });
  });
  it("waits at least 5 minutes, spends at least 0.5 HBAR and never drafts a 0% trigger", () => {
    const card = habitToCard({ ...clearHabitFound(), medianGapMin: 0.5, medianDipPct: -0.01, medianSize: 0.1 });
    expect(card.conditions.minMinutesSinceLastTrade).toBe(5);
    expect(card.action.sizeAmount).toBe(0.5);
    expect(card.conditions.priceChangePct).toBe(-0.01);
  });
});

describe("habitSentence", () => {
  it("is one plain sentence from the habit's numbers", () => {
    expect(habitSentence(clearHabitFound(), "SAUCE")).toBe(
      "In 12 trades over 44 minutes you bought SAUCE after it fell about 0.6% within 1 minute, usually with 2 HBAR, about every 4 minutes.",
    );
  });
  it("uses days and hours for longer habits and mentions sells only when present", () => {
    const habit: Habit = { ...clearHabitFound(), periodDays: 3, medianGapMin: 360, windowMin: 15, takeProfitPct: 1.5 };
    expect(habitSentence(habit)).toBe(
      `In 12 trades over 3 days you bought ${TOKEN_A} after it fell about 0.6% within 15 minutes, usually with 2 HBAR, about every 6 hours. You usually sold about 1.5% above your buy price.`,
    );
  });
});

describe("sentenceUsesOnlyHabitNumbers", () => {
  const habit: Habit = { ...clearHabitFound(), takeProfitPct: 1.5 };
  it("accepts the code-built sentence, with or without a symbol", () => {
    expect(sentenceUsesOnlyHabitNumbers(habitSentence(habit), habit)).toBe(true);
    expect(sentenceUsesOnlyHabitNumbers(habitSentence(habit, "SAUCE"), habit, "SAUCE")).toBe(true);
  });
  it("accepts each code-built wording and nothing else, not even a harmless re-wording", () => {
    const variants = habitSentenceVariants(habit, "SAUCE");
    expect(variants).toHaveLength(3);
    expect(new Set(variants).size).toBe(3);
    expect(variants[0]).toBe(habitSentence(habit, "SAUCE"));
    for (const v of variants) {
      expect(sentenceUsesOnlyHabitNumbers(`  ${v.replace(/ /g, "  ")} `, habit, "SAUCE")).toBe(true);
      // Every wording carries every number of the habit.
      for (const n of ["12 t", "44 minutes", "0.6%", "1 minute", "2 HBAR", "4 minutes", "1.5%"]) expect(v).toContain(n);
    }
    const reworded = variants[0]!.replace(/^In /, "Across ");
    expect(sentenceUsesOnlyHabitNumbers(reworded, habit, "SAUCE")).toBe(false);
    // A wording built for another habit or another token name does not pass.
    expect(sentenceUsesOnlyHabitNumbers(variants[1]!, { ...habit, medianSize: 3 }, "SAUCE")).toBe(false);
    expect(sentenceUsesOnlyHabitNumbers(variants[1]!, habit, "HBARX")).toBe(false);
  });
  it("rejects sentences made only of plain words and the habit's own numbers that say something else", () => {
    for (const bad of [
      "In 12 trades over 44 minutes you bought SAUCE and made about 0.6% within 1 minute, usually with 2 HBAR, about every 4 minutes. You usually sold about 1.5% above your buy price.",
      "In 12 trades over 44 minutes, after you bought SAUCE it fell about 0.6% within 1 minute, usually with 2 HBAR, about every 4 minutes. You usually sold about 1.5% above your buy price.",
      "SAUCE is a buy: in 12 trades over 44 minutes it fell about 0.6% within 1 minute, usually with 2 HBAR, about every 4 minutes. You usually sold about 1.5% above your buy price.",
      "In 12 trades over 44 minutes you bought SAUCE each time it was up about 0.6% within 1 minute, usually with 2 HBAR, about every 4 minutes. You usually sold about 1.5% above your buy price.",
    ]) {
      expect(sentenceUsesOnlyHabitNumbers(bad, habit, "SAUCE"), bad).toBe(false);
    }
  });
  it("accepts a re-wording that changes the order but keeps each number with its unit", () => {
    const h = { ...habit, takeProfitPct: undefined, count: 13, periodDays: 21 / 1440, medianDipPct: -0.45, windowMin: 60, medianSize: 1, medianGapMin: 1.5 };
    expect(habitSentence(h, "SAUCE")).toBe("In 13 trades over 21 minutes you bought SAUCE after it fell about 0.45% within 60 minutes, usually with 1 HBAR, about every 1.5 minutes.");
    expect(sentenceUsesOnlyHabitNumbers("Over 21 minutes you made 13 trades buying SAUCE after its price fell about 0.45% within 60 minutes, usually spending 1 HBAR each time, roughly every 1.5 minutes.", h, "SAUCE")).toBe(true);
    // The same numbers moved to other units are refused.
    expect(sentenceUsesOnlyHabitNumbers("Over 13 minutes, you made 21 trades buying SAUCE after it fell about 1% within 60 minutes, usually spending 0.45 HBAR each time, roughly every 1.5 minutes.", h, "SAUCE")).toBe(false);
  });
  it("picks the short window when a long one only adds a few buys", () => {
    // A slow drift down before the history makes every buy look like a dip over 60 minutes.
    const drifted = { trades: mixedHistory().trades, prices: [{ at: new Date(Date.parse(mixedHistory().prices[0]!.at) - 30 * 60_000).toISOString(), price: mixedHistory().prices[0]!.price * 1.01 }, ...mixedHistory().prices] };
    const [h] = habitsOf(drifted);
    expect(h?.windowMin).toBe(1);
    expect(h?.count).toBe(habitsOf(mixedHistory())[0]!.count);
  });
  it("rejects a re-wording that drops, moves or reuses a number", () => {
    expect(sentenceUsesOnlyHabitNumbers("You tend to put 2 HBAR into SAUCE when it drops roughly 0.6% in 1 minute (12 times so far).", habit, "SAUCE")).toBe(false);
    expect(sentenceUsesOnlyHabitNumbers("A dip of 0.6% is your cue.", habit, "SAUCE")).toBe(false);
    expect(sentenceUsesOnlyHabitNumbers("You like SAUCE.", habit, "SAUCE")).toBe(false);
  });
  it("rejects claims about results, advice, predictions and numbers spelled as words", () => {
    const code = habitSentence(habit, "SAUCE");
    for (const extra of ["and made a solid profit", "so you should buy more", "and it will go up", "a great return", "about twenty times", "and you gained each time"]) {
      expect(sentenceUsesOnlyHabitNumbers(code.replace(/.$/, ` ${extra}.`), habit, "SAUCE")).toBe(false);
    }
  });
  it("rejects wording outside the plain vocabulary, whatever it claims", () => {
    const code = habitSentence(habit, "SAUCE");
    const add = (extra: string) => code.replace(/.$/, ` ${extra}.`);
    for (const bad of [
      add("and your buys paid off nicely"),
      add("and beat the market"),
      add("so keep doing this, it is a smart strategy"),
      add("and you ought to arm this card because it is safe"),
      add("and it is likely going to rise again soon"),
      add("and every single buy ended up in the green"),
      add("(in thousands)"),
      code.replace("fell", "rose"),
      code.replace("you bought", "you never bought"),
      code.replace("SAUCE", "BITCOIN"),
      code.replace("SAUCE", "pSAUCErofit"),
      code.replace("0.6%", "０.6%"),
      code.replace("2 HBAR", "2 HBAR ½"),
    ]) {
      expect(sentenceUsesOnlyHabitNumbers(bad, habit, "SAUCE"), bad).toBe(false);
    }
  });
  it("rejects lengths of time that swapped places", () => {
    const h = { ...habit, takeProfitPct: undefined, periodDays: 28 / 1440, windowMin: 1, medianGapMin: 1.5 };
    const code = habitSentence(h, "SAUCE");
    expect(code).toContain("over 28 minutes");
    const swapped = code.replace("over 28 minutes", "over 1.5 minutes").replace("every 1.5 minutes", "every 28 minutes");
    expect(sentenceUsesOnlyHabitNumbers(code, h, "SAUCE")).toBe(true);
    expect(sentenceUsesOnlyHabitNumbers(swapped, h, "SAUCE")).toBe(false);
  });
  it("does not count buys that follow the account's own sell (a round trip is not a dip buy)", () => {
    // Before every buy the account itself sold the token a few seconds earlier.
    const ownSells = clear.trades.map((t, i) => ({ ...t, ts: new Date(Date.parse(t.ts) - 8000).toISOString(), tokenIn: t.tokenOut, tokenOut: "HBAR" as const, amountIn: t.amountOut, amountOut: t.amountIn, txId: `0.0.9@${5000 + i}.000000001` }));
    expect(extractHabits([...clear.trades, ...ownSells], { [TOKEN_A]: clear.prices })).toEqual([]);
  });
  it("counts small own sells together, and a sell for another token always", () => {
    const sellBefore = (ms: number, tokenOut: string, share: number, tag: number) =>
      clear.trades.map((t, i) => ({ ...t, ts: new Date(Date.parse(t.ts) - ms).toISOString(), tokenIn: t.tokenOut, tokenOut, amountIn: 1, amountOut: share * t.amountIn, txId: `0.0.9@${tag + i}.000000001` }));
    // Two sells of 0.49 x the buy each: together they are no longer small.
    const twoSmall = [...sellBefore(8000, "HBAR", 0.49, 7000), ...sellBefore(6000, "HBAR", 0.49, 8000)];
    expect(extractHabits([...clear.trades, ...twoSmall], { [TOKEN_A]: clear.prices })).toEqual([]);
    expect(extractHabits([...clear.trades, ...sellBefore(8000, TOKEN_B, 0.0001, 9000)], { [TOKEN_A]: clear.prices })).toEqual([]);
  });
  it("ignores an own sell too small to have caused the drop", () => {
    const dustSells = clear.trades.map((t, i) => ({ ...t, ts: new Date(Date.parse(t.ts) - 8000).toISOString(), tokenIn: t.tokenOut, tokenOut: "HBAR" as const, amountIn: 0.02, amountOut: 0.001, txId: `0.0.9@${6000 + i}.000000001` }));
    expect(extractHabits([...clear.trades, ...dustSells], { [TOKEN_A]: clear.prices })[0]).toMatchObject({ count: 12, windowMin: 1 });
  });
  it("falls back to a longer window when the short one has too few buys for a habit", () => {
    // 4 buys after fast drops and 1 after a slow slide: 1 minute explains 4 (below the minimum), 5 minutes all 5.
    const fast = dipHistory({ drops: [0.6, 0.6, 0.6, 0.6], cycleMin: 20 });
    const slow = slowDipHistory();
    const shift = (iso: string) => new Date(Date.parse(iso) + 100 * 60_000).toISOString();
    const lastSlide = { trades: slow.trades.slice(0, 1).map((t) => ({ ...t, ts: shift(t.ts), txId: "0.0.1001@9999.000000000" })), prices: slow.prices.slice(1, 6).map((p) => ({ ...p, at: shift(p.at) })) };
    const [h, ...rest] = habitsOf(merge(fast, lastSlide));
    expect(rest).toEqual([]);
    expect(h).toMatchObject({ count: 5, windowMin: 5 });
  });
  it("counts a trade passed twice once", () => {
    expect(extractHabits([...clear.trades, ...clear.trades], { [TOKEN_A]: clear.prices })).toEqual(habitsOf(clear));
  });
  it("gives no habit, and does not throw, for dust-sized buys", () => {
    const dust = clear.trades.map((t) => ({ ...t, amountIn: 0.00004 }));
    expect(extractHabits(dust, { [TOKEN_A]: clear.prices })).toEqual([]);
  });
  it("rejects a sentence with an invented number", () => {
    expect(sentenceUsesOnlyHabitNumbers("You bought SAUCE 12 times after it fell about 0.8%.", habit)).toBe(false);
    expect(sentenceUsesOnlyHabitNumbers("In 12 trades you made 37 HBAR.", habit)).toBe(false);
    expect(sentenceUsesOnlyHabitNumbers("You spent 2,000 HBAR.", habit)).toBe(false);
  });
  it("does not let the token ID's digits vouch for other numbers", () => {
    expect(sentenceUsesOnlyHabitNumbers(`You bought ${TOKEN_A} with 1183558 HBAR.`, habit)).toBe(false);
  });
});

describe("habitEvidenceHashInput", () => {
  it("is canonical JSON that does not depend on evidence order", () => {
    const habit = clearHabitFound();
    const reversed = { ...habit, evidenceTxIds: [...habit.evidenceTxIds].reverse() };
    expect(habitEvidenceHashInput(reversed)).toBe(habitEvidenceHashInput(habit));
    expect(habitEvidenceHashInput(habit)).toBe(canonicalJson({ ...habit, evidenceTxIds: [...habit.evidenceTxIds].sort() }));
    expect(habitEvidenceHashInput({ ...habit, medianSize: 3 })).not.toBe(habitEvidenceHashInput(habit));
  });
});

// `merge` is used by the replay tests; keep the import honest here too.
it("fixtures: merge joins histories", () => {
  expect(merge(clear, fourDipBuys()).trades).toHaveLength(16);
});

describe("sell habits", () => {
  // One buy of 1000 tokens, then five sells of 100 tokens, each 1 minute after a +1% rise.
  function riseSells() {
    const prices = [{ at: at(0), price: BASE_PRICE }];
    const trades = [{ ts: at(0), tokenIn: "HBAR", tokenOut: TOKEN_A, amountIn: 1000 * BASE_PRICE, amountOut: 1000, txId: "0.0.1001@1.0" }];
    for (let i = 0; i < 5; i++) {
      const m = 1000 + i * 300;
      prices.push({ at: at(m - 3), price: BASE_PRICE }, { at: at(m - 1), price: BASE_PRICE * 1.01 }, { at: at(m + 1), price: BASE_PRICE });
      trades.push(sell(TOKEN_A, m, 100, BASE_PRICE * 1.01));
    }
    return { trades, prices };
  }

  it("finds selling after a rise, with the share of the holding sold", () => {
    const h = riseSells();
    const found = extractHabits(h.trades, { [TOKEN_A]: h.prices });
    const s = found.find((x) => x.side === "sell")!;
    expect(s).toMatchObject({ side: "sell", token: TOKEN_A, medianDipPct: 1, count: 5, windowMin: 5 });
    // 100 of 1000, 900, 800, 700, 600: the median is 100/800.
    expect(s.medianSellPct).toBe(12.5);
    expect(HabitSchema.safeParse(s).success).toBe(true);
    expect(habitSentence(s, "SAUCE")).toMatch(/^In 5 trades over .* you sold SAUCE after it rose about 1% within 5 minutes, usually for .* HBAR, about 12.5% of what you held/);
    expect(sentenceUsesOnlyHabitNumbers(habitSentenceVariants(s, "SAUCE")[2]!, s, "SAUCE")).toBe(true);
  });

  it("drafts a sell card: 0.8 x the rise, the median share, no floor", () => {
    const h = riseSells();
    const s = extractHabits(h.trades, { [TOKEN_A]: h.prices }).find((x) => x.side === "sell")!;
    const card = habitToCard(s);
    expect(card.action).toEqual({ side: "sell", tokenOut: TOKEN_A, sellPct: 13 });
    expect(card.conditions).toMatchObject({ priceChangePct: 0.8, windowMin: 5, maxExposurePct: 0 });
    expect(CardInputSchema.safeParse(card).success).toBe(true);
  });

  it("leaves buy habits exactly as before: no side field, so their evidence hash is unchanged", () => {
    const b = clearHabitFound();
    expect("side" in b).toBe(false);
    expect(habitEvidenceHashInput(b)).not.toContain("side");
  });

  it("a sell right after the account's own buy is a round trip, not evidence", () => {
    const h = riseSells();
    // A buy worth more than half of each sale, 2 minutes before every sell.
    const extra = h.trades.slice(1).map((t, i) => ({ ts: at(1000 + i * 300 - 2), tokenIn: "HBAR", tokenOut: TOKEN_A, amountIn: 10, amountOut: 200, txId: `0.0.1001@9.${i}` }));
    const found = extractHabits([...h.trades, ...extra], { [TOKEN_A]: h.prices });
    expect(found.find((x) => x.side === "sell")).toBeUndefined();
  });
});
