"use client";

import { canonicalTokenId, poolHealth, safeTokenSymbol, TokenIdSchema, type PoolHealth } from "@alter/core";
import { useEffect, useState } from "react";

/** A token's Uniswap V2 ETH pool, as Make your own card shows it before arming. */
export type TokenPool =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; tokenId: string; symbol: string; poolEth: number; health: Exclude<PoolHealth, "none"> }
  | { state: "none"; tokenId: string; symbol: string | null; message: string }
  | { state: "error"; message: string };

/** What GET /tokens/price answered, read as a pool. Pure, so the rules are tested without fetch. */
export function readPool(tokenId: string, status: number, body: { symbol?: string; poolEth?: number; noPool?: boolean; error?: string }): TokenPool {
  const symbol = body.symbol ? safeTokenSymbol(body.symbol, tokenId) : null;
  const named = symbol && symbol !== tokenId ? `${symbol} (${tokenId})` : tokenId;
  if (status === 404) {
    return body.noPool
      ? { state: "none", tokenId, symbol, message: `Uniswap has no ETH pool for ${named}, so Alter can't trade it.` }
      : { state: "none", tokenId, symbol: null, message: `Base Sepolia has no stock at ${tokenId}.` };
  }
  const poolEth = body.poolEth;
  if (status !== 200 || typeof poolEth !== "number") return { state: "error", message: body.error ?? "Couldn't read the stock's pool just now." };
  const health = poolHealth(poolEth);
  if (health === "none") return { state: "none", tokenId, symbol, message: `The ${named} pool is empty, so Alter can't trade it.` };
  return { state: "ready", tokenId, symbol: symbol ?? tokenId, poolEth, health };
}

const WAIT_MS = 400;

/** The pool of the token ID typed or picked, read once typing pauses. Not a token ID yet: idle. */
export function useTokenPool(raw: string): TokenPool {
  const tokenId = canonicalTokenId(raw.trim());
  const valid = TokenIdSchema.safeParse(tokenId).success;
  const [pool, setPool] = useState<{ tokenId: string; pool: TokenPool } | null>(null);
  useEffect(() => {
    if (!valid) return;
    let alive = true;
    const t = setTimeout(async () => {
      let next: TokenPool;
      try {
        const res = await fetch(`/tokens/price?token=${encodeURIComponent(tokenId)}`, { cache: "no-store" });
        next = readPool(tokenId, res.status, (await res.json().catch(() => ({}))) as Parameters<typeof readPool>[2]);
      } catch {
        next = { state: "error", message: "Couldn't read the stock's pool just now." };
      }
      if (alive) setPool({ tokenId, pool: next });
    }, WAIT_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [tokenId, valid]);
  if (!valid) return { state: "idle" };
  return pool?.tokenId === tokenId ? pool.pool : { state: "loading" };
}
