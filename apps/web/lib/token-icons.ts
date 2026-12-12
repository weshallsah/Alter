// Token logos: only the few shipped in /public. Alter has no remote token list on Base Sepolia (no new service),
// so every other token gets the coin fallback. Pure, so the lookup rules are tested without fetch.

/** Logos shipped in /public, by upper-case symbol. */
export const LOCAL_LOGOS: Readonly<Record<string, string>> = { ETH: "/tokens/eth.svg", WETH: "/tokens/eth.svg" };

/** The logo for a token symbol, or null for the coin fallback. */
export function resolveTokenIcon({ symbol }: { symbol?: string | null }): string | null {
  const sym = (symbol ?? "").trim().toUpperCase();
  return (sym && LOCAL_LOGOS[sym]) || null;
}
