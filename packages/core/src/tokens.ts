// The tokens Alter offers by name on Hedera testnet: those with the deepest SaucerSwap V1 HBAR pools
// (read from the V1 factory on 2026-12-06). Any other token can still be named by its ID.
// Testnet has several tokens per symbol (three called USDC, three called HBARX), so a symbol alone never
// picks a token outside this list.

export interface ListedToken {
  tokenId: string;
  symbol: string;
  name: string;
}

export const LISTED_TOKENS: readonly ListedToken[] = [
  { tokenId: "0.0.1183558", symbol: "SAUCE", name: "Sauce" },
  { tokenId: "0.0.2231533", symbol: "HBARX", name: "Stader HBARX" },
  { tokenId: "0.0.5449", symbol: "USDC", name: "USD Coin" },
  { tokenId: "0.0.5529", symbol: "DAI", name: "Dai" },
  { tokenId: "0.0.5599", symbol: "ALPHA", name: "Alpha" },
  { tokenId: "0.0.5365", symbol: "CLXY", name: "Calaxy" },
];

export const listedToken = (tokenId: string): ListedToken | undefined => LISTED_TOKENS.find((t) => t.tokenId === tokenId);

/**
 * Under this much HBAR a pool is small: one card-sized trade moves its price by a share the owner should see
 * before arming, and the Charter's slippage limit may refuse the trade.
 */
export const SMALL_POOL_HBAR = 5_000;

export type PoolHealth = "none" | "small" | "ok";

/** How a token's HBAR pool looks for trading: none (no pool, or an empty one), small, or ok. */
export function poolHealth(poolHbar: number | null): PoolHealth {
  if (poolHbar === null || !(poolHbar > 0)) return "none";
  return poolHbar < SMALL_POOL_HBAR ? "small" : "ok";
}

/**
 * About how much worse than the current price a buy of `hbar` fills in a constant-product pool holding `poolHbar`,
 * in percent, the pool fee aside. This is what the Charter's slippage limit measures.
 * (Paying in Δ HBAR returns y·Δ/(R+Δ) tokens instead of y·Δ/R, a shortfall of Δ/(R+Δ).)
 */
export const priceImpactPct = (hbar: number, poolHbar: number): number => (poolHbar > 0 && hbar >= 0 ? (hbar / (poolHbar + hbar)) * 100 : Infinity);
