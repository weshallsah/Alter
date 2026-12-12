import { describe, expect, it } from "vitest";
import { diagnose, maxBuyEth, type CoachCard, type CoachInput } from "./coach.js";

const AAPL = "0x7112e0d6cca43cdb58450476d2d3691e00db9969";
const TSLA = "0xcac85009c63e8685256cb729fffbba85830047ef";
const card = (id: string, tokenId: string, tokenSymbol: string, sizeEth: number | null, side: "buy" | "sell" = "buy"): CoachCard => ({ id, status: "armed", tokenId, tokenSymbol, side, sizeEth, updatedAt: "2026-12-01T00:00:00Z" });
const input = (o: Omit<Partial<CoachInput>, "charter"> & { charter?: Partial<CoachInput["charter"]> }): CoachInput => ({ refusals: [], cards: [], poolEth: {}, spentTodayEth: 0, dayStart: "2026-12-12T00:00:00Z", agent: { paused: false, revoked: false }, ...o, charter: { ...CHARTER, ...o.charter } });
const CHARTER: CoachInput["charter"] = { maxSlippageBps: 100, dailyCapEth: 0.1, bannedTokens: [], allowedTokens: [AAPL, TSLA] };

/** Expected slippage of a buy as the worker measures it: spot vs. a Uniswap V2 quote with the 0.3% fee. */
const v2Slippage = (x: number, R: number) => 1 - (0.997 * R) / (R + 0.997 * x);

describe("maxBuyEth", () => {
  it("returns a size whose slippage, as the worker measures it, is inside the limit", () => {
    for (const [R, bps] of [[0.0207, 100], [0.01, 100], [1, 50], [5, 300]] as const) {
      const x = maxBuyEth(R, bps);
      expect(x).toBeGreaterThan(0);
      expect(v2Slippage(x, R)).toBeLessThanOrEqual(bps / 10_000);
    }
  });
  it("gives 0.00013 ETH for the tAAPL demo pool at a 1% limit", () => {
    expect(maxBuyEth(0.0207, 100)).toBe(0.00013);
  });
  it("gives 0 when the limit is no bigger than the pool fee, or there is no pool", () => {
    expect(maxBuyEth(1, 30)).toBe(0);
    expect(maxBuyEth(0, 100)).toBe(0);
  });
});

describe("diagnose", () => {
  it("returns nothing when nothing was refused", () => {
    expect(diagnose(input({ cards: [card("a", AAPL, "tAAPL", 0.01)] }))).toEqual([]);
  });

  it("sample 1: tAAPL cards too big for the pool -> resize each to what fits", () => {
    const out = diagnose(
      input({
        cards: [card("a1", AAPL, "tAAPL", 0.01), card("a2", AAPL, "tAAPL", 0.01)],
        poolEth: { [AAPL]: 0.0207 },
        refusals: [
          { cardId: "a1", check: "slippage", at: "2026-12-12T15:50:18Z", amountEth: 0.01, slippageBps: 3280 },
          { cardId: "a2", check: "slippage", at: "2026-12-12T15:50:23Z", amountEth: 0.01, slippageBps: 3280 },
        ],
      }),
    );
    expect(out).toHaveLength(2);
    expect(out[0]!.key).toBe("a2:slippage"); // same count, newest first
    for (const f of out) {
      expect(f.fix).toMatchObject({ kind: "resize", fromEth: 0.01, toEth: 0.00013 });
      expect(f.mistake).toBe("Your tAAPL buys of 0.01 ETH are too big for tAAPL's market, which holds only 0.0207 ETH: each buy would push the price about 32.8% against you, and your Charter allows 1%.");
      expect(f.fixText).toBe("Apply sets this card to 0.00013 ETH a trade, which fits your limit.");
    }
  });

  it("sample 2: two tTSLA cards, only the big one is refused -> one finding, for the big one", () => {
    const out = diagnose(
      input({
        cards: [card("small", TSLA, "tTSLA", 0.0001), card("big", TSLA, "tTSLA", 0.01)],
        poolEth: { [TSLA]: 0.02 },
        refusals: [{ cardId: "big", check: "slippage", at: "2026-12-12T16:02:56Z", amountEth: 0.01, slippageBps: 3350 }],
      }),
    );
    expect(out.map((f) => f.cardId)).toEqual(["big"]);
    expect(out[0]!.fix.kind).toBe("resize");
  });

  it("sample 3: daily cap used up -> one owner-level finding that raises the cap to fit", () => {
    const out = diagnose(
      input({
        charter: { dailyCapEth: 0.02 },
        spentTodayEth: 0.02,
        cards: [card("x", AAPL, "tAAPL", 0.01), card("y", TSLA, "tTSLA", 0.01)],
        refusals: [
          { cardId: "x", check: "daily_cap", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 },
          { cardId: "y", check: "daily_cap", at: "2026-12-12T11:00:00Z", amountEth: 0.01, slippageBps: 0 },
          { cardId: "x", check: "daily_cap", at: "2026-12-12T12:00:00Z", amountEth: 0.01, slippageBps: 0 },
        ],
      }),
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "owner:daily_cap", cardId: null, refusals: 3, lastAt: "2026-12-12T12:00:00Z", fix: { kind: "raise_daily_cap", toEth: 0.03 } });
    expect(out[0]!.mistake).toBe("Your cards spent 0.02 ETH today and your daily cap is 0.02 ETH, so the rest were refused until it resets at midnight UTC.");
  });

  it("daily cap with a card bigger than the whole cap -> resize that card to the cap", () => {
    const out = diagnose(
      input({
        charter: { dailyCapEth: 0.005 },
        cards: [card("x", AAPL, "tAAPL", 0.01)],
        refusals: [{ cardId: "x", check: "daily_cap", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 }],
      }),
    );
    expect(out[0]!.fix).toEqual({ kind: "resize", cardId: "x", fromEth: 0.01, toEth: 0.005 });
  });

  it("banned token -> delete the card; token not allowed -> the signed allow flow", () => {
    const out = diagnose(
      input({
        charter: { bannedTokens: [AAPL], allowedTokens: [AAPL] },
        cards: [card("b", AAPL, "tAAPL", 0.01), card("n", TSLA, "tTSLA", 0.01)],
        refusals: [
          { cardId: "b", check: "token_banned", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 },
          { cardId: "n", check: "token_allowlisted", at: "2026-12-12T09:00:00Z", amountEth: 0.01, slippageBps: 0 },
        ],
      }),
    );
    expect(out.map((f) => f.fix)).toEqual([{ kind: "delete_card", cardId: "b" }, { kind: "allow_token", tokenId: TSLA }]);
    expect(out[0]!.mistake).toBe("Your Charter bans tAAPL, so this card can never trade.");
  });

  it("a pool too small for any allowed size says so and offers no resize", () => {
    const out = diagnose(
      input({
        cards: [card("t", AAPL, "tAAPL", 0.001)],
        poolEth: { [AAPL]: 0.005 },
        refusals: [{ cardId: "t", check: "slippage", at: "2026-12-12T10:00:00Z", amountEth: 0.001, slippageBps: 1900 }],
      }),
    );
    expect(out[0]!.fix).toEqual({ kind: "none" });
    expect(out[0]!.mistake).toContain("This market is too small to trade at your limit.");
  });

  it("skips per_trade_limit, unknown checks and refusals of deleted cards", () => {
    const out = diagnose(
      input({
        cards: [card("a", AAPL, "tAAPL", 0.01)],
        refusals: [
          { cardId: "a", check: "per_trade_limit", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 },
          { cardId: "gone", check: "slippage", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 3000 },
        ],
      }),
    );
    expect(out).toEqual([]);
  });

  it("a sell card or an unknown pool gets the mistake but no made-up size", () => {
    const out = diagnose(
      input({
        cards: [card("s", AAPL, "tAAPL", null, "sell")],
        refusals: [{ cardId: "s", check: "slippage", at: "2026-12-12T10:00:00Z", amountEth: 0.004, slippageBps: 250 }],
      }),
    );
    expect(out[0]).toMatchObject({ fix: { kind: "none" }, fixText: "", mistake: "Your tAAPL sales would get about 2.5% less than the price, and your Charter allows 1%." });
  });

  it("a revoked key gets its own finding, not 'paused'", () => {
    const out = diagnose(input({ agent: { paused: false, revoked: true }, cards: [card("a", AAPL, "tAAPL", 0.01)], refusals: [{ cardId: "a", check: "revoked", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 }] }));
    expect(out[0]).toMatchObject({ key: "owner:revoked", mistake: "You took away Alter's permission to trade from your vault, so no card trades." });
  });

  it("daily-cap refusals from before today are over", () => {
    const out = diagnose(input({ charter: { dailyCapEth: 0.02 }, cards: [card("x", AAPL, "tAAPL", 0.01)], refusals: [{ cardId: "x", check: "daily_cap", at: "2026-12-11T23:00:00Z", amountEth: 0.01, slippageBps: 0 }] }));
    expect(out).toEqual([]);
  });

  it("a card already resized to fit, or a Charter already changed, is not reported again", () => {
    const out = diagnose(
      input({
        cards: [card("a", AAPL, "tAAPL", 0.00013), card("b", TSLA, "tTSLA", 0.01)],
        poolEth: { [AAPL]: 0.0207 },
        refusals: [
          { cardId: "a", check: "slippage", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 3280 },
          { cardId: "b", check: "token_banned", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 },
        ],
      }),
    );
    expect(out).toEqual([]);
  });

  it("a slippage refusal the current limit would now allow is not reported", () => {
    const out = diagnose(
      input({
        charter: { maxSlippageBps: 10_000 },
        cards: [card("a", AAPL, "tAAPL", 0.01)],
        poolEth: { [AAPL]: 0.0207 },
        refusals: [{ cardId: "a", check: "slippage", at: "2026-12-12T15:50:18Z", amountEth: 0.01, slippageBps: 3280 }],
      }),
    );
    expect(out).toEqual([]);
  });

  it("review: a paused or revoked finding goes once the agent is resumed or restored", () => {
    const refusals = [
      { cardId: "a", check: "paused", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 },
      { cardId: "a", check: "revoked", at: "2026-12-12T11:00:00Z", amountEth: 0.01, slippageBps: 0 },
    ];
    expect(diagnose(input({ cards: [card("a", AAPL, "tAAPL", 0.01)], refusals }))).toEqual([]);
    expect(diagnose(input({ agent: { paused: true, revoked: false }, cards: [card("a", AAPL, "tAAPL", 0.01)], refusals })).map((f) => f.key)).toEqual(["owner:paused"]);
  });

  it("review: a daily-cap finding goes once the cap was raised enough, so it never proposes a lower cap", () => {
    const out = diagnose(
      input({
        charter: { dailyCapEth: 0.05 },
        spentTodayEth: 0.02,
        cards: [card("x", AAPL, "tAAPL", 0.01)],
        refusals: [{ cardId: "x", check: "daily_cap", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 0 }],
      }),
    );
    expect(out).toEqual([]);
  });

  it("review: the over-the-cap card must be one that was refused", () => {
    const out = diagnose(
      input({
        charter: { dailyCapEth: 0.005 },
        spentTodayEth: 0.004,
        cards: [card("small", AAPL, "tAAPL", 0.002), { ...card("big", TSLA, "tTSLA", 0.01), status: "paused" }],
        refusals: [{ cardId: "small", check: "daily_cap", at: "2026-12-12T10:00:00Z", amountEth: 0.002, slippageBps: 0 }],
      }),
    );
    expect(out[0]!.fix).toEqual({ kind: "raise_daily_cap", toEth: 0.006 });
  });

  it("review: refusals from before the card last changed do not count", () => {
    const out = diagnose(
      input({
        cards: [{ ...card("a", AAPL, "tAAPL", 0.005), updatedAt: "2026-12-12T12:00:00Z" }],
        poolEth: { [AAPL]: 0.0207 },
        refusals: [{ cardId: "a", check: "slippage", at: "2026-12-12T10:00:00Z", amountEth: 0.01, slippageBps: 3280 }],
      }),
    );
    expect(out).toEqual([]);
  });
});
