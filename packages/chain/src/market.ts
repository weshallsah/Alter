import type { Network } from "@alter/core";
import { factoryAbi, pairAbi, routerAbi } from "./abi.js";
import { requireEnv } from "./env.js";
import { NETWORKS } from "./networks.js";
import { getToken, idToAddress, readContract, type Address, type TokenInfo } from "./mirror.js";

export const HBAR_DECIMALS = 8;
export const TINYBARS_PER_HBAR = 100_000_000n;

export const routerAddress = () => requireEnv("SAUCERSWAP_ROUTER") as Address;
export const whbarAddress = () => idToAddress(requireEnv("WHBAR_TOKEN_ID"));

export interface PoolState {
  token: TokenInfo;
  pair: Address;
  /** WHBAR reserve in tinybars. */
  reserveHbar: bigint;
  /** Token reserve in the token's smallest unit. */
  reserveToken: bigint;
  /** Spot price from the reserves: HBAR per one whole token. */
  priceHbar: number;
}

const pairCache = new Map<string, { pair: Address; hbarIsToken0: boolean }>();

/** Thrown when a token has no SaucerSwap V1 HBAR pool. */
export class NoPoolError extends Error {}

/**
 * The token's V1 HBAR pair. Without `network` the router and WHBAR come from env
 * (testnet, as before); with it they come from NETWORKS, so mainnet can be read.
 */
export async function findPair(token: TokenInfo, network?: Network) {
  const key = `${network ?? ""}:${token.tokenId}`;
  const hit = pairCache.get(key);
  if (hit) return hit;
  const whbar = network ? idToAddress(NETWORKS[network].whbarTokens[0]!) : whbarAddress();
  const factory = network
    ? idToAddress(NETWORKS[network].v1Factory)
    : ((await readContract(routerAddress(), routerAbi, "factory")) as Address);
  const pair = (await readContract(factory, factoryAbi, "getPair", [whbar, token.address], network)) as Address;
  if (/^0x0+$/.test(pair)) throw new NoPoolError(`no SaucerSwap V1 HBAR pool for token ${token.tokenId}`);
  const token0 = (await readContract(pair, pairAbi, "token0", [], network)) as Address;
  const found = { pair, hbarIsToken0: token0.toLowerCase() === whbar.toLowerCase() };
  pairCache.set(key, found);
  return found;
}

/** Spot price of a token's SaucerSwap V1 HBAR pool, read from the pair's reserves on testnet. */
export async function getPool(tokenId: string): Promise<PoolState> {
  const token = await getToken(tokenId);
  const { pair, hbarIsToken0 } = await findPair(token);
  const [r0, r1] = (await readContract(pair, pairAbi, "getReserves")) as [bigint, bigint, number];
  const reserveHbar = hbarIsToken0 ? r0 : r1;
  const reserveToken = hbarIsToken0 ? r1 : r0;
  return { token, pair, reserveHbar, reserveToken, priceHbar: spotPrice(reserveHbar, reserveToken, token.decimals) };
}

export function spotPrice(reserveHbar: bigint, reserveToken: bigint, tokenDecimals: number): number {
  return Number(reserveHbar) / 10 ** HBAR_DECIMALS / (Number(reserveToken) / 10 ** tokenDecimals);
}

/** Router quote: token units received for `amountInTinybar` HBAR (fee and price impact included). */
export async function quoteHbarToToken(amountInTinybar: bigint, tokenAddress: Address): Promise<bigint> {
  const amounts = (await readContract(routerAddress(), routerAbi, "getAmountsOut", [
    amountInTinybar,
    [whbarAddress(), tokenAddress],
  ])) as bigint[];
  return amounts[amounts.length - 1]!;
}

/** Tinybars the router would pay now for `amountIn` of a token (its smallest unit). */
export async function quoteTokenToHbar(amountIn: bigint, tokenAddress: Address): Promise<bigint> {
  const amounts = (await readContract(routerAddress(), routerAbi, "getAmountsOut", [amountIn, [tokenAddress, whbarAddress()]])) as bigint[];
  return amounts[amounts.length - 1]!;
}

/** The smallest output the trade may return for a slippage tolerance in basis points. */
export function minOutForSlippage(quotedOut: bigint, slippageBps: number): bigint {
  return (quotedOut * BigInt(10_000 - slippageBps)) / 10_000n;
}

/**
 * Constant-product maths (0.3% fee): HBAR to sell into the pool so the token's
 * HBAR price rises by `percent`. Buying the token with HBAR pushes its price up.
 */
export function hbarInForPriceRise(reserveHbar: bigint, percent: number): bigint {
  // price ~ (rH + dx) ^ 2 / k, so dx = rH * (sqrt(1 + p) - 1); the fee adds ~0.15%.
  const factor = Math.sqrt(1 + percent / 100) - 1;
  return BigInt(Math.ceil(Number(reserveHbar) * factor * 1.0015));
}

/** Token units to sell into the pool so the token's HBAR price falls by `percent`. */
export function tokenInForPriceDrop(reserveToken: bigint, percent: number): bigint {
  const factor = 1 / Math.sqrt(1 - percent / 100) - 1;
  return BigInt(Math.ceil(Number(reserveToken) * factor * 1.0015));
}
