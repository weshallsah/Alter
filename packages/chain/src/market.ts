import { factoryAbi, pairAbi, routerAbi } from "./abi.js";
import { publicClient, requireEnv, type Address, type ChainClient } from "./env.js";
import { getToken, type TokenInfo } from "./tokens.js";
import { ETH_DECIMALS } from "./units.js";

/** The Uniswap V2 Router02 (V2_ROUTER). */
export const routerAddress = () => requireEnv("V2_ROUTER") as Address;
/** WETH, the ETH leg of every pool and swap path (WETH). */
export const wethAddress = () => requireEnv("WETH") as Address;

export interface PoolState {
  token: TokenInfo;
  pair: Address;
  /** WETH reserve in wei. */
  reserveEth: bigint;
  /** Token reserve in the token's smallest unit. */
  reserveToken: bigint;
  /** Spot price from the reserves: ETH per one whole token. */
  priceEth: number;
}

const pairCache = new Map<string, { pair: Address; ethIsToken0: boolean }>();

/** Forget cached pair lookups (tests). */
export const clearPairCache = () => pairCache.clear();

/** Thrown when a token has no WETH pool on the router's factory. */
export class NoPoolError extends Error {}

/** The token's V2 WETH pair, from the router's factory. Cached. */
export async function findPair(token: TokenInfo, client: ChainClient = publicClient()) {
  const hit = pairCache.get(token.address);
  if (hit) return hit;
  const weth = wethAddress();
  const factory = await client.readContract({ address: routerAddress(), abi: routerAbi, functionName: "factory" });
  const pair = await client.readContract({ address: factory, abi: factoryAbi, functionName: "getPair", args: [weth, token.address] });
  if (/^0x0+$/.test(pair)) throw new NoPoolError(`no Uniswap V2 ETH pool for token ${token.tokenId}`);
  const token0 = await client.readContract({ address: pair, abi: pairAbi, functionName: "token0" });
  const found = { pair: pair.toLowerCase() as Address, ethIsToken0: token0.toLowerCase() === weth.toLowerCase() };
  pairCache.set(token.address, found);
  return found;
}

/** Spot price of a token's WETH pool, read from the pair's reserves. */
export async function getPool(tokenId: string, client: ChainClient = publicClient()): Promise<PoolState> {
  const token = await getToken(tokenId, client);
  const { pair, ethIsToken0 } = await findPair(token, client);
  const [r0, r1] = await client.readContract({ address: pair, abi: pairAbi, functionName: "getReserves" });
  const reserveEth = ethIsToken0 ? r0 : r1;
  const reserveToken = ethIsToken0 ? r1 : r0;
  return { token, pair, reserveEth, reserveToken, priceEth: spotPrice(reserveEth, reserveToken, token.decimals) };
}

/** ETH per one whole token from the pool reserves (wei, and the token's smallest unit). */
export function spotPrice(reserveEth: bigint, reserveToken: bigint, tokenDecimals: number): number {
  return Number(reserveEth) / 10 ** ETH_DECIMALS / (Number(reserveToken) / 10 ** tokenDecimals);
}

/** Router quote: token units received for `amountInWei` of ETH (fee and price impact included). */
export async function quoteEthToToken(amountInWei: bigint, tokenAddress: Address, client: ChainClient = publicClient()): Promise<bigint> {
  const amounts = await client.readContract({ address: routerAddress(), abi: routerAbi, functionName: "getAmountsOut", args: [amountInWei, [wethAddress(), tokenAddress]] });
  return amounts[amounts.length - 1]!;
}

/** Wei the router would pay now for `amountIn` of a token (its smallest unit). */
export async function quoteTokenToEth(amountIn: bigint, tokenAddress: Address, client: ChainClient = publicClient()): Promise<bigint> {
  const amounts = await client.readContract({ address: routerAddress(), abi: routerAbi, functionName: "getAmountsOut", args: [amountIn, [tokenAddress, wethAddress()]] });
  return amounts[amounts.length - 1]!;
}

/** The smallest output the trade may return for a slippage tolerance in basis points. */
export function minOutForSlippage(quotedOut: bigint, slippageBps: number): bigint {
  return (quotedOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * Constant-product maths (0.3% fee): wei of ETH to put into the pool so the token's
 * ETH price rises by `percent`. Buying the token with ETH pushes its price up.
 */
export function ethInForPriceRise(reserveEth: bigint, percent: number): bigint {
  // price ~ (rE + dx) ^ 2 / k, so dx = rE * (sqrt(1 + p) - 1); the fee adds ~0.15%.
  const factor = Math.sqrt(1 + percent / 100) - 1;
  return BigInt(Math.ceil(Number(reserveEth) * factor * 1.0015));
}

/** Token units to sell into the pool so the token's ETH price falls by `percent`. */
export function tokenInForPriceDrop(reserveToken: bigint, percent: number): bigint {
  const factor = 1 / Math.sqrt(1 - percent / 100) - 1;
  return BigInt(Math.ceil(Number(reserveToken) * factor * 1.0015));
}
