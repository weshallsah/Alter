import { describe, expect, it } from "vitest";
import { cardFromExtraction, compilePrompt, onlyQuoted, type Extraction } from "./compile.js";

const known = [{ tokenId: "0x00000000000000000000000000000000000a1001", symbol: "tAAPL" }];
const TEXT =
  "When tAAPL falls 2% within 10 minutes, buy 1 ETH of it. Wait 5 minutes between trades and stop at 50% of the wallet.";
const full: Extraction = {
  isTradingRule: true,
  token: "tAAPL",
  action: "buy",
  direction: "fall",
  percent: 2,
  windowMinutes: 10,
  sizeEth: 1,
  sellPercent: null,
  sizeInOtherUnit: null,
  cooldownMinutes: 5,
  maxExposurePercent: 50,
  quotes: {
    token: "tAAPL",
    move: "falls 2%",
    window: "within 10 minutes",
    size: "buy 1 ETH",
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
    expect(r.card.action).toEqual({ tokenOut: "0x00000000000000000000000000000000000a1001", sizeAmount: 1 });
    expect(r.sentence).toBe(
      "When tAAPL falls 2% or more within 10 minutes, buy tAAPL with 1 ETH, at most once every 5 minutes and only while tAAPL is under 50% of the wallet.",
    );
    expect(r.assumptions).toEqual([]);
  });

  const asks: [string, Partial<Extraction>, RegExp][] = [
    ["size missing", { sizeEth: null }, /How many ETH/],
    ["size in dollars", { sizeEth: null, sizeInOtherUnit: "$10" }, /you wrote "\$10"/],
    ["window missing", { windowMinutes: null }, /time window/],
    ["percent missing", { percent: null }, /price move/],
    ["direction missing", { direction: null }, /price move/],
    ["token missing", { token: null }, /Which stock/],
    ["unknown token", { token: "DOGE", quotes: { ...full.quotes, token: "When" } }, /don't know the stock "DOGE"/],
    ["sell rule without a share", { action: "sell" }, /What percent of the holding/],
    ["sell rule sized in ETH", { action: "sell", sizeInOtherUnit: "5 ETH" }, /you wrote "5 ETH"/],
    ["neither buy nor sell", { action: "other" }, /buy or sell/],
    ["not a rule", { isTradingRule: false }, /could not read/],
  ];
  it.each(asks)("asks instead of guessing: %s", (_name, patch, question) => {
    const r = cardFromExtraction(TEXT, { ...full, ...patch }, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions.join(" ")).toMatch(question);
  });

  it("builds a sell card: a rise, a share of the holding, no floor unless one is stated", () => {
    const text = "When tAAPL rises 3% within 1 hour, sell 25% of it. Wait 30 minutes between sales.";
    const sell: Extraction = {
      ...full,
      action: "sell",
      direction: "rise",
      percent: 3,
      windowMinutes: 60,
      sizeEth: null,
      sellPercent: 25,
      cooldownMinutes: 30,
      maxExposurePercent: null,
      quotes: { token: "tAAPL", move: "rises 3%", window: "within 1 hour", size: "sell 25% of it", cooldown: "Wait 30 minutes", exposure: null },
    };
    const r = cardFromExtraction(text, sell, known);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.card.action).toEqual({ side: "sell", tokenOut: "0x00000000000000000000000000000000000a1001", sellPct: 25 });
    expect(r.card.conditions).toEqual({ priceChangePct: 3, windowMin: 60, minMinutesSinceLastTrade: 30, maxExposurePct: 0 });
    expect(r.sentence).toBe("When tAAPL rises 3% or more within 60 minutes, sell 25% of the tAAPL held, at most once every 30 minutes.");
    expect(r.assumptions).toEqual([]);
    // A share the owner never wrote is dropped, so it becomes a question.
    const unquoted = cardFromExtraction(text, { ...sell, quotes: { ...sell.quotes, size: "sell half" } }, known);
    expect(unquoted.status).toBe("questions");
  });

  it("asks which token when a symbol names more than one, and never guesses", () => {
    const two = [...known, { tokenId: "0x00000000000000000000000000000000000a5449", symbol: "USDC" }, { tokenId: "0x0000000000000000000000000000000000a43850", symbol: "USDC" }, { tokenId: "0x00000000000000000000000000000000000a5449", symbol: "USDC" }];
    const text = TEXT.replace("tAAPL falls", "USDC falls");
    const r = cardFromExtraction(text, { ...full, token: "USDC", quotes: { ...full.quotes, token: "USDC" } }, two);
    expect(r.status === "questions" && r.questions.join(" ")).toMatch(/More than one stock is called USDC: 0x00000000000000000000000000000000000a5449 or 0x0000000000000000000000000000000000a43850/);
    // The same token known twice (listed and in the Charter) is still one token.
    const once = cardFromExtraction(text, { ...full, token: "USDC", quotes: { ...full.quotes, token: "USDC" } }, [{ tokenId: "0x00000000000000000000000000000000000a5449", symbol: "USDC" }, { tokenId: "0x00000000000000000000000000000000000a5449", symbol: "USDC" }]);
    expect(once.status === "ok" && once.card.action.tokenOut).toBe("0x00000000000000000000000000000000000a5449");
  });

  it("asks every missing thing at once", () => {
    const r = cardFromExtraction(TEXT, { ...full, sizeEth: null, windowMinutes: null }, known);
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
    const text = "When 0x0000000000000000000000000000000000000777 rises 2% within 10 minutes, buy 1 ETH of it.";
    const r = cardFromExtraction(text, { ...full, token: "0x0000000000000000000000000000000000000777", direction: "rise", quotes: { ...full.quotes, token: "0x0000000000000000000000000000000000000777", move: "rises 2%", cooldown: null, exposure: null } }, known);
    expect(r.status === "ok" && r.card.action.tokenOut).toBe("0x0000000000000000000000000000000000000777");
    expect(r.status === "ok" && r.card.conditions.priceChangePct).toBe(2);
  });
});

describe("token IDs", () => {
  it("matches a known token however its address is cased", () => {
    const upper = `0x${"00000000000000000000000000000000000a1001".toUpperCase()}`;
    const text = `When ${upper} falls 2% within 10 minutes, buy 1 ETH of it.`;
    const q = { ...full.quotes, token: upper, cooldown: null, exposure: null };
    const r = cardFromExtraction(text, { ...full, token: upper, quotes: q }, known);
    expect(r.status === "ok" && r.card.action.tokenOut).toBe("0x00000000000000000000000000000000000a1001");
  });

  it("asks about an ID that is no address", () => {
    const text = "When 12345 falls 2% within 10 minutes, buy 1 ETH of it.";
    const q = { ...full.quotes, token: "12345", cooldown: null, exposure: null };
    const unknown = cardFromExtraction(text, { ...full, token: "12345", quotes: q }, known);
    expect(unknown.status === "questions" && unknown.questions.join(" ")).toMatch(/don't know the stock "12345"/);
  });
});

describe("never guesses a required field", () => {
  it("asks for the size when the model supplies one the text does not contain", () => {
    const text = "Buy tAAPL when it falls 2% within 10 minutes.";
    const invented: Extraction = { ...full, sizeEth: 5, quotes: { ...full.quotes, size: "buy 5 ETH", cooldown: null, exposure: null } };
    const r = cardFromExtraction(text, invented, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions.join(" ")).toMatch(/How many ETH/);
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
    const text = "When tAAPL falls 2% within an hour, buy 1 ETH of it.";
    const x = onlyQuoted(text, { ...full, windowMinutes: 60, quotes: { ...full.quotes, window: "within an hour" } });
    expect(x.windowMinutes).toBe(60);
  });

  it("treats an unbacked optional limit as not stated, and says so", () => {
    const r = cardFromExtraction(TEXT, { ...full, maxExposurePercent: 20, quotes: { ...full.quotes, exposure: "keep it under 20%" } }, known);
    expect(r.status === "ok" && r.card.conditions.maxExposurePct).toBe(50);
    expect(r.status === "ok" && r.assumptions.join(" ")).toMatch(/exposure/);
  });

  const RULE = "When tAAPL falls 2% within 10 minutes, ";
  const bare = { ...full, cooldownMinutes: null, maxExposurePercent: null, quotes: { ...full.quotes, size: "buy 1 ETH", cooldown: null, exposure: null } };
  it.each<[string, string, Partial<Extraction>, Partial<Extraction["quotes"]>, RegExp]>([
    ["a wait under 5 minutes", "buy 1 ETH of it. Wait 2 minutes between trades.", { cooldownMinutes: 2 }, { cooldown: "Wait 2 minutes" }, /^A card must wait at least 5 minutes/],
    ["a size under 0.00005 ETH", "buy 0.00001 ETH of it.", { sizeEth: 0.00001 }, { size: "buy 0.00001 ETH" }, /^A card must spend at least 0.00005 ETH/],
    ["an exposure over 50%", "buy 1 ETH of it. Stop at 80% of the wallet.", { maxExposurePercent: 80 }, { exposure: "Stop at 80% of the wallet" }, /^A card must stop buying .* 50% of the wallet\.$/],
  ])("refuses %s in plain words", (_name, tail, patch, quotes, question) => {
    const r = cardFromExtraction(RULE + tail, { ...bare, ...patch, quotes: { ...bare.quotes, ...quotes } }, known);
    expect(r.status).toBe("questions");
    if (r.status === "questions") expect(r.questions).toEqual([expect.stringMatching(question)]);
  });
});

describe("compilePrompt", () => {
  it("wraps the owner's text as data", () => {
    expect(compilePrompt("buy tAAPL")).toContain("<rule>\nbuy tAAPL\n</rule>");
  });
});
