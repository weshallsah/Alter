import { describe, expect, it } from "vitest";
import { cardFromExtraction, compilePrompt, onlyQuoted, type Extraction } from "./compile.js";

const known = [{ tokenId: "0.0.1183558", symbol: "SAUCE" }];
const TEXT =
  "When SAUCE falls 2% within 10 minutes, buy 1 HBAR of it. Wait 5 minutes between trades and stop at 50% of the wallet.";
const full: Extraction = {
  isTradingRule: true,
  token: "SAUCE",
  action: "buy",
  direction: "fall",
  percent: 2,
  windowMinutes: 10,
  sizeHbar: 1,
  sellPercent: null,
  sizeInOtherUnit: null,
  cooldownMinutes: 5,
  maxExposurePercent: 50,
  quotes: {
    token: "SAUCE",
    move: "falls 2%",
    window: "within 10 minutes",
    size: "buy 1 HBAR",
    cooldown: "Wait 5 minutes",
    exposure: "stop at 50% of the wallet",
  },
};

describe("cardFromExtraction", () => {
  it("builds a CardInput and one sentence from a complete rule", () => {
    const r = cardFromExtraction(TEXT, full, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.sourceText).toBe(TEXT);
    expect(r.card.conditions).toEqual({ priceChangePct: -2, windowMin: 10, minMinutesSinceLastTrade: 5, maxExposurePct: 50 });
    expect(r.card.action).toEqual({ tokenOut: "0.0.1183558", sizeAmount: 1 });
    expect(r.sentence).toBe(
      "When SAUCE falls 2% or more within 10 minutes, buy SAUCE with 1 HBAR, at most once every 5 minutes and only while SAUCE is under 50% of the wallet.",
    );
    expect(r.assumptions).toEqual([]);
  });

  const asks: [string, Partial<Extraction>, RegExp][] = [
    ["size missing", { sizeHbar: null }, /How many HBAR/],
    ["size in dollars", { sizeHbar: null, sizeInOtherUnit: "$10" }, /you wrote "\$10"/],
    ["window missing", { windowMinutes: null }, /time window/],
    ["percent missing", { percent: null }, /price move/],
    ["direction missing", { direction: null }, /price move/],
    ["token missing", { token: null }, /Which token/],
    ["unknown token", { token: "DOGE", quotes: { ...full.quotes, token: "When" } }, /don't know the token "DOGE"/],
    ["sell rule without a share", { action: "sell" }, /What percent of the holding/],
    ["sell rule sized in HBAR", { action: "sell", sizeInOtherUnit: "5 HBAR" }, /you wrote "5 HBAR"/],
    ["neither buy nor sell", { action: "other" }, /buy or sell/],
    ["not a rule", { isTradingRule: false }, /could not read/],
  ];
  it.each(asks)("asks instead of guessing: %s", (_name, patch, question) => {
    const r = cardFromExtraction(TEXT, { ...full, ...patch }, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions.join(" ")).toMatch(question);
  });

  it("builds a sell card: a rise, a share of the holding, no floor unless one is stated", () => {
    const text = "When SAUCE rises 3% within 1 hour, sell 25% of it. Wait 30 minutes between sales.";
    const sell: Extraction = {
      ...full,
      action: "sell",
      direction: "rise",
      percent: 3,
      windowMinutes: 60,
      sizeHbar: null,
      sellPercent: 25,
      cooldownMinutes: 30,
      maxExposurePercent: null,
      quotes: { token: "SAUCE", move: "rises 3%", window: "within 1 hour", size: "sell 25% of it", cooldown: "Wait 30 minutes", exposure: null },
    };
    const r = cardFromExtraction(text, sell, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.action).toEqual({ side: "sell", tokenOut: "0.0.1183558", sellPct: 25 });
    expect(r.card.conditions).toEqual({ priceChangePct: 3, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 0 });
    expect(r.sentence).toBe("When SAUCE rises 3% or more within 60 minutes, sell 25% of the SAUCE held, at most once every 30 minutes.");
    expect(r.assumptions).toEqual([]);
    // A share the owner never wrote is dropped, so it becomes a question.
    const unquoted = cardFromExtraction(text, { ...sell, quotes: { ...sell.quotes, size: "sell half" } }, known);
    expect(unquoted.status).toBe("questions");
  });

  it("asks which token when a symbol names more than one, and never guesses", () => {
    const two = [...known, { tokenId: "0.0.5449", symbol: "USDC" }, { tokenId: "0.0.4385062", symbol: "USDC" }, { tokenId: "0.0.5449", symbol: "USDC" }];
    const text = TEXT.replace("SAUCE falls", "USDC falls");
    const r = cardFromExtraction(text, { ...full, token: "USDC", quotes: { ...full.quotes, token: "USDC" } }, two);
    expect(r.status === "questions" && r.questions.join(" ")).toMatch(/More than one token is called USDC: 0.0.5449 or 0.0.4385062/);
    // The same token known twice (listed and in the Charter) is still one token.
    const once = cardFromExtraction(text, { ...full, token: "USDC", quotes: { ...full.quotes, token: "USDC" } }, [{ tokenId: "0.0.5449", symbol: "USDC" }, { tokenId: "0.0.5449", symbol: "USDC" }]);
    expect(once.status === "ok" && once.card.action.tokenOut).toBe("0.0.5449");
  });

  it("asks every missing thing at once", () => {
    const r = cardFromExtraction(TEXT, { ...full, sizeHbar: null, windowMinutes: null }, known);
    expect(r.status === "questions" && r.questions.length).toBe(2);
  });

  it("states every assumption it made for optional limits", () => {
    const r = cardFromExtraction(TEXT, { ...full, cooldownMinutes: null, maxExposurePercent: null }, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.conditions.minMinutesSinceLastTrade).toBe(10);
    expect(r.card.conditions.maxExposurePct).toBe(50);
    expect(r.assumptions).toHaveLength(2);
  });

  it("accepts a token ID the owner typed, and a rise rule", () => {
    const text = "When 0.0.777 rises 2% within 10 minutes, buy 1 HBAR of it.";
    const r = cardFromExtraction(text, { ...full, token: "0.0.777", direction: "rise", quotes: { ...full.quotes, token: "0.0.777", move: "rises 2%", cooldown: null, exposure: null } }, known);
    expect(r.status === "ok" && r.card.action.tokenOut).toBe("0.0.777");
    expect(r.status === "ok" && r.card.conditions.priceChangePct).toBe(2);
  });
});

describe("token IDs", () => {
  it("matches a known token however its ID is written, and never takes a padded ID as a new token", () => {
    const text = "When 0.0.01183558 falls 2% within 10 minutes, buy 1 HBAR of it.";
    const q = { ...full.quotes, token: "0.0.01183558", cooldown: null, exposure: null };
    const r = cardFromExtraction(text, { ...full, token: "0.0.01183558", quotes: q }, known);
    expect(r.status === "ok" && r.card.action.tokenOut).toBe("0.0.1183558");
    const unknown = cardFromExtraction(text.replace("01183558", "0777"), { ...full, token: "0.0.0777", quotes: { ...q, token: "0.0.0777" } }, known);
    expect(unknown.status === "questions" && unknown.questions.join(" ")).toMatch(/don't know the token "0.0.0777"/);
  });
});

describe("never guesses a required field", () => {
  it("asks for the size when the model supplies one the text does not contain", () => {
    const text = "Buy SAUCE when it falls 2% within 10 minutes.";
    const invented: Extraction = { ...full, sizeHbar: 5, quotes: { ...full.quotes, size: "buy 5 HBAR", cooldown: null, exposure: null } };
    const r = cardFromExtraction(text, invented, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions.join(" ")).toMatch(/How many HBAR/);
  });

  it("asks when the model's number differs from the number in its quote", () => {
    const r = cardFromExtraction(TEXT, { ...full, percent: 3 }, known);
    expect(r.status === "questions" && r.questions.join(" ")).toMatch(/price move/);
  });

  it("asks when a field has no quote at all", () => {
    const r = cardFromExtraction(TEXT, { ...full, quotes: { ...full.quotes, window: null } }, known);
    expect(r.status === "questions" && r.questions.join(" ")).toMatch(/time window/);
  });

  it("allows a converted window when its words are in the text", () => {
    const text = "When SAUCE falls 2% within an hour, buy 1 HBAR of it.";
    const x = onlyQuoted(text, { ...full, windowMinutes: 60, quotes: { ...full.quotes, window: "within an hour" } });
    expect(x.windowMinutes).toBe(60);
  });

  it("treats an unbacked optional limit as not stated, and says so", () => {
    const r = cardFromExtraction(TEXT, { ...full, maxExposurePercent: 20, quotes: { ...full.quotes, exposure: "keep it under 20%" } }, known);
    expect(r.status === "ok" && r.card.conditions.maxExposurePct).toBe(50);
    expect(r.status === "ok" && r.assumptions.join(" ")).toMatch(/exposure/);
  });

  const RULE = "When SAUCE falls 2% within 10 minutes, ";
  const bare = { ...full, cooldownMinutes: null, maxExposurePercent: null, quotes: { ...full.quotes, size: "buy 1 HBAR", cooldown: null, exposure: null } };
  it.each<[string, string, Partial<Extraction>, Partial<Extraction["quotes"]>, RegExp]>([
    ["a wait under 5 minutes", "buy 1 HBAR of it. Wait 2 minutes between trades.", { cooldownMinutes: 2 }, { cooldown: "Wait 2 minutes" }, /^A card must wait at least 5 minutes/],
    ["a size under 0.5 HBAR", "buy 0.2 HBAR of it.", { sizeHbar: 0.2 }, { size: "buy 0.2 HBAR" }, /^A card must spend at least 0.5 HBAR/],
    ["an exposure over 50%", "buy 1 HBAR of it. Stop at 80% of the wallet.", { maxExposurePercent: 80 }, { exposure: "Stop at 80% of the wallet" }, /^A card must stop buying .* 50% of the wallet\.$/],
  ])("refuses %s in plain words", (_name, tail, patch, quotes, question) => {
    const r = cardFromExtraction(RULE + tail, { ...bare, ...patch, quotes: { ...bare.quotes, ...quotes } }, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions).toEqual([expect.stringMatching(question)]);
  });
});

describe("compilePrompt", () => {
  it("wraps the owner's text as data", () => {
    expect(compilePrompt("buy SAUCE")).toContain("<rule>\nbuy SAUCE\n</rule>");
  });
});
