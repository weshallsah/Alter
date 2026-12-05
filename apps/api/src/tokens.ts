import { getToken, getVaultAllowlist, type Address } from "@alter/chain";
import { safeTokenSymbol } from "@alter/core";

export interface LiveToken {
  tokenId: string;
  /** A short plain symbol, or the token ID when the creator's symbol is not safe to show. */
  symbol: string;
  name: string;
  decimals: number;
}

const CACHE_MS = 30_000;
let cache: { at: number; vault: string; value: LiveToken[] } | undefined;
export const clearTokenCache = () => {
  cache = undefined;
};

/**
 * The tokens the agent may trade: the vault's allowlist, read from its TokenAllowedSet
 * events, with each token's symbol, name and decimals from the mirror node. Nothing is
 * hardcoded: with no vault configured the list is empty.
 */
export async function vaultTokens(vault: string | undefined = process.env.SMART_WALLET_ADDRESS): Promise<LiveToken[]> {
  if (!vault) return [];
  if (cache && cache.vault === vault && Date.now() - cache.at < CACHE_MS) return cache.value;
  const ids = await getVaultAllowlist(vault as Address);
  const value = await Promise.all(
    ids.map(async (tokenId) => {
      const t = await getToken(tokenId);
      return { tokenId, symbol: safeTokenSymbol(t.symbol, tokenId), name: t.name.slice(0, 60), decimals: t.decimals };
    }),
  );
  cache = { at: Date.now(), vault, value };
  return value;
}
