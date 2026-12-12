import { beforeEach, describe, expect, it } from "vitest";
import { clearPairCache, ethInForPriceRise, findPair, getPool, minOutForSlippage, NoPoolError, quoteEthToToken, quoteTokenToEth, spotPrice, tokenInForPriceDrop } from "./market.js";
import { clearTokenCache } from "./tokens.js";
import { fakeClient, PAIR, setEnv, TOKEN, WETH } from "./__testing__/fake-client.js";

beforeEach(() => {
  setEnv();
  clearPairCache();
  clearTokenCache();
});

describe("price maths", () => {
  it("is ETH per whole token from the reserves", () => {
    // 0.01 ETH against 1000 tokens (18 decimals) is 0.00001 ETH each.
    expect(spotPrice(10n ** 16n, 1000n * 10n ** 18n, 18)).toBeCloseTo(0.00001, 12);
    // A 6-decimal token: 0.01 ETH against 1000 tokens.
    expect(spotPrice(10n ** 16n, 1000n * 10n ** 6n, 6)).toBeCloseTo(0.00001, 12);
  });

  it("takes the slippage off a quote in basis points", () => {
    expect(minOutForSlippage(10_000n, 100)).toBe(9_900n);
    expect(minOutForSlippage(10_000n, 0)).toBe(10_000n);
    expect(minOutForSlippage(10_000n, 10_000)).toBe(0n);
    expect(minOutForSlippage(7n, 50)).toBe(6n);
  });

  it("sizes the ETH that lifts the price by a percent, from the reserves", () => {
    const reserve = 10n ** 16n;
    const dx = ethInForPriceRise(reserve, 10);
    // Constant product without fee: price ~ (R + dx)^2 / k, so +10% needs dx ~ R * (sqrt(1.1) - 1) = 4.88% of R, plus the 0.15% fee allowance.
    expect(Number(dx) / Number(reserve)).toBeCloseTo((Math.sqrt(1.1) - 1) * 1.0015, 6);
    expect(ethInForPriceRise(reserve, 0)).toBe(0n);
  });

  it("sizes the tokens that drop the price by a percent", () => {
    const reserve = 1000n * 10n ** 18n;
    const dx = tokenInForPriceDrop(reserve, 20);
    expect(Number(dx) / Number(reserve)).toBeCloseTo((1 / Math.sqrt(0.8) - 1) * 1.0015, 6);
    expect(tokenInForPriceDrop(reserve, 0)).toBe(0n);
  });
});

describe("reading a pool", () => {
  it("finds the WETH pair and reads the price, with WETH as token0", async () => {
    const client = fakeClient({ reserves: [10n ** 16n, 1000n * 10n ** 18n], ethIsToken0: true, tokenSymbol: "tAAPL" });
    const pool = await getPool(TOKEN.toUpperCase().replace("0X", "0x"), client);
    expect(pool.pair).toBe(PAIR);
    expect(pool.token).toMatchObject({ tokenId: TOKEN, address: TOKEN, symbol: "tAAPL", decimals: 18 });
    expect(pool.reserveEth).toBe(10n ** 16n);
    expect(pool.reserveToken).toBe(1000n * 10n ** 18n);
    expect(pool.priceEth).toBeCloseTo(0.00001, 12);
  });

  it("reads the reserves the other way round when the token is token0", async () => {
    const client = fakeClient({ reserves: [1000n * 10n ** 6n, 10n ** 16n], ethIsToken0: false, tokenDecimals: 6, tokenSymbol: "T" });
    const pool = await getPool(TOKEN, client);
    expect(pool.reserveEth).toBe(10n ** 16n);
    expect(pool.reserveToken).toBe(1000n * 10n ** 6n);
    expect(pool.priceEth).toBeCloseTo(0.00001, 12);
  });

  it("throws NoPoolError for a token with no WETH pair, and caches a found pair", async () => {
    await expect(getPool(TOKEN, fakeClient({ hasPair: false, tokenSymbol: "T" }))).rejects.toBeInstanceOf(NoPoolError);
    const client = fakeClient({ tokenSymbol: "T" });
    const token = { tokenId: TOKEN, address: TOKEN as `0x${string}`, symbol: "T", decimals: 18 };
    await findPair(token, client);
    await findPair(token, client);
    expect(client.calls.filter((c) => c.method === "readContract" && (c.args[1] === "getPair")).length).toBe(1);
  });

  it("falls back to the address when a token has no readable symbol", async () => {
    const pool = await getPool(TOKEN, fakeClient({}));
    expect(pool.token.symbol).toBe(TOKEN);
  });

  it("quotes through the router with WETH in the path", async () => {
    const seen: unknown[][] = [];
    const client = {
      async readContract({ functionName, args }: { functionName: string; args: unknown[] }) {
        seen.push([functionName, ...args]);
        return [args[0] as bigint, 42n];
      },
    } as never;
    expect(await quoteEthToToken(5n, TOKEN, client)).toBe(42n);
    expect(await quoteTokenToEth(7n, TOKEN, client)).toBe(42n);
    expect(seen[0]).toEqual(["getAmountsOut", 5n, [WETH, TOKEN]]);
    expect(seen[1]).toEqual(["getAmountsOut", 7n, [TOKEN, WETH]]);
  });
});
