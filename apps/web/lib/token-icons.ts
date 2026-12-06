import { LISTED_TOKENS } from "@alter/core";

// Token logos for any token, not just the few we ship. The logos come from SaucerSwap's token list
// (served by GET /tokens/icons), keyed by token ID. Pure, so the lookup rules are tested without fetch.

/** Logos we ship in /public. They win over the list, and HBAR is not in the list at all. */
export const LOCAL_LOGOS: Readonly<Record<string, string>> = { SAUCE: "/tokens/sauce.png", WBTC: "/tokens/wbtc.png", HBAR: "/tokens/hbar.png" };

export interface IconIndex {
  /** Token ID → logo URL. */
  byId: Record<string, string>;
  /** Upper-case symbol → logo URL, only where the symbol names one token we can tell apart. */
  bySymbol: Record<string, string>;
}

export const EMPTY_INDEX: IconIndex = { byId: {}, bySymbol: {} };

/** One entry of SaucerSwap's GET /tokens list; only the fields we read. */
export interface SaucerToken {
  id?: unknown;
  symbol?: unknown;
  icon?: unknown;
}

const TOKEN_ID = /^0\.0\.\d+$/;

function iconUrl(icon: unknown): string | null {
  if (typeof icon !== "string" || !icon.trim()) return null;
  try {
    const u = new URL(icon.trim());
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Builds the index from SaucerSwap's token list. A symbol maps to a logo only when it is a listed token's symbol
 * (that token's logo) or when exactly one token with a logo carries it: testnet has three USDCs, and a symbol
 * alone must not pick the wrong one's face.
 */
export function buildIconIndex(list: readonly SaucerToken[]): IconIndex {
  const byId: Record<string, string> = {};
  const seen = new Map<string, Set<string>>(); // symbol → logos of every token carrying it
  for (const t of list) {
    if (typeof t.id !== "string" || !TOKEN_ID.test(t.id)) continue;
    const src = iconUrl(t.icon);
    if (!src) continue;
    byId[t.id] = src;
    if (typeof t.symbol === "string" && t.symbol.trim()) {
      const sym = t.symbol.trim().toUpperCase();
      if (!seen.has(sym)) seen.set(sym, new Set());
      seen.get(sym)!.add(src);
    }
  }
  const bySymbol: Record<string, string> = {};
  for (const [sym, srcs] of seen) if (srcs.size === 1) bySymbol[sym] = [...srcs][0]!;
  for (const t of LISTED_TOKENS) {
    const src = byId[t.tokenId];
    if (src) bySymbol[t.symbol.toUpperCase()] = src;
    else delete bySymbol[t.symbol.toUpperCase()]; // a listed token without a logo keeps the coin, not a namesake's logo
  }
  return { byId, bySymbol };
}

/**
 * The logo for a token, or null for the coin fallback. Order: a logo we ship, the token's own logo by ID,
 * then by symbol (listed tokens first, see buildIconIndex).
 */
export function resolveTokenIcon(index: IconIndex, { symbol, tokenId }: { symbol?: string | null; tokenId?: string | null }): string | null {
  const sym = (symbol ?? "").trim().toUpperCase();
  if (sym && LOCAL_LOGOS[sym]) return LOCAL_LOGOS[sym]!;
  if (tokenId && index.byId[tokenId]) return index.byId[tokenId]!;
  // A symbol field holding an ID (callers fall back to the ID when the symbol is unknown).
  if (sym && TOKEN_ID.test(sym) && index.byId[sym]) return index.byId[sym]!;
  if (sym && index.bySymbol[sym]) return index.bySymbol[sym]!;
  return null;
}
