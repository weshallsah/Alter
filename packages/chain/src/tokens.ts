import { erc20Abi } from "./abi.js";
import { publicClient, type Address, type ChainClient } from "./env.js";

export interface TokenInfo {
  /** The token's lowercase address (the same value as `address`; the name is kept to limit churn). */
  tokenId: string;
  address: Address;
  symbol: string;
  decimals: number;
}

const tokenCache = new Map<string, TokenInfo>();

/** Forget cached token reads (tests). */
export const clearTokenCache = () => tokenCache.clear();

/** An ERC-20's symbol and decimals, read once per address and cached. */
export async function getToken(address: string, client: ChainClient = publicClient()): Promise<TokenInfo> {
  const key = address.toLowerCase() as Address;
  const hit = tokenCache.get(key);
  if (hit) return hit;
  const [decimals, symbol] = await Promise.all([
    client.readContract({ address: key, abi: erc20Abi, functionName: "decimals" }),
    // A token whose symbol() is missing or not a string is still tradable: show its address instead.
    client.readContract({ address: key, abi: erc20Abi, functionName: "symbol" }).catch(() => key as string),
  ]);
  const info: TokenInfo = { tokenId: key, address: key, symbol, decimals: Number(decimals) };
  tokenCache.set(key, info);
  return info;
}

/** `holder`'s balance of an ERC-20 in the token's smallest unit. */
export async function erc20Balance(token: string, holder: string, client: ChainClient = publicClient()): Promise<bigint> {
  return client.readContract({ address: token.toLowerCase() as Address, abi: erc20Abi, functionName: "balanceOf", args: [holder as Address] });
}
