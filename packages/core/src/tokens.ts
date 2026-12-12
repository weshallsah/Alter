// The tokens Alter offers by name come from the tokenized-stocks API at runtime (see @alter/chain stocks.ts);
// nothing is listed in code. Any other token can still be named by its address.

export interface ListedToken {
  /** Lowercase ERC-20 address. */
  tokenId: string;
  symbol: string;
  name: string;
}

/** The listed token with this address, from the `listed` list the caller fetched. */
export const listedToken = (listed: readonly ListedToken[], tokenId: string): ListedToken | undefined =>
  listed.find((t) => t.tokenId === tokenId.toLowerCase());

/** The listed token with this symbol (case-insensitive), from the `listed` list the caller fetched. */
export const listedTokenBySymbol = (listed: readonly ListedToken[], symbol: string): ListedToken | undefined =>
  listed.find((t) => t.symbol.toLowerCase() === symbol.trim().toLowerCase());

/**
 * Under this much ETH a pool is small: one card-sized trade moves its price by a share the owner should see
 * before arming, and the Charter's slippage limit may refuse the trade. The demo pools hold about 0.01 ETH.
 */
export const SMALL_POOL_ETH = 0.005;

export type PoolHealth = "none" | "small" | "ok";

/** How a token's ETH pool looks for trading: none (no pool, or an empty one), small, or ok. */
export function poolHealth(poolEth: number | null): PoolHealth {
  if (poolEth === null || !(poolEth > 0)) return "none";
  return poolEth < SMALL_POOL_ETH ? "small" : "ok";
}

/**
 * About how much worse than the current price a buy of `eth` fills in a constant-product pool holding `poolEth`,
 * in percent, the pool fee aside. This is what the Charter's slippage limit measures.
 * (Paying in x ETH returns y*x/(R+x) tokens instead of y*x/R, a shortfall of x/(R+x).)
 */
export const priceImpactPct = (eth: number, poolEth: number): number => (poolEth > 0 && eth >= 0 ? (eth / (poolEth + eth)) * 100 : Infinity);
