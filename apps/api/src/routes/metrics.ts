import { decodeLimitsLog, decodeSwapLog, getPool, getToken, getVaultLogs, networkName, readWallet, type Address, type VaultLimits, type VaultSwap } from "@alter/chain";
import { safeTokenSymbol } from "@alter/core";
import { schema } from "@alter/db";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { HttpError, requireDb, type AppDeps } from "../deps.js";
import { overallMetrics, type OverallMetrics, type TokenFacts } from "../overall-metrics.js";

let cache: { at: number; value: OverallMetrics } | undefined;

/**
 * The wallet's overall metrics: trades, HBAR spent, tokens acquired, average buy price next to
 * the current pool price, daily cap used per day, asks and refusals. Swaps and limits come from
 * the vault's events on the mirror node; asks and refusals from the decisions table.
 * Per-card metrics stay on GET /cards.
 */
export const metricsRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/metrics", async () => {
    const db = requireDb(deps);
    const address = process.env.SMART_WALLET_ADDRESS as Address | undefined;
    if (!address) throw new HttpError(503, "No smart wallet is configured: set SMART_WALLET_ADDRESS in .env.");
    if (cache && Date.now() - cache.at < 15_000) return { metrics: cache.value };

    let swaps: VaultSwap[];
    let limits: VaultLimits[];
    let holdings: { tokenId: string; balance: bigint }[];
    let vaultSince: string | null = null;
    try {
      const logs = await getVaultLogs(address);
      swaps = logs.map(decodeSwapLog).filter((s): s is VaultSwap => s !== null);
      limits = logs.map(decodeLimitsLog).filter((l): l is VaultLimits => l !== null);
      vaultSince = logs.reduce<string | null>((min, l) => (min === null || Number(l.timestamp) < Number(min) ? l.timestamp : min), null);
      holdings = (await readWallet(address)).tokens;
    } catch (err) {
      app.log.warn(err);
      throw new HttpError(502, `Could not read the vault from Hedera ${networkName()} (mirror node) just now.`);
    }

    const tokens = new Map<string, TokenFacts>();
    for (const tokenId of new Set([...swaps.map((s) => s.tokenOut), ...holdings.map((h) => h.tokenId)])) {
      const info = await getToken(tokenId).catch(() => null);
      if (!info) continue;
      const balance = holdings.find((h) => h.tokenId === tokenId)?.balance ?? 0n;
      tokens.set(tokenId, {
        symbol: safeTokenSymbol(info.symbol, tokenId),
        decimals: info.decimals,
        poolPriceHbar: await getPool(tokenId)
          .then((p) => p.priceHbar)
          .catch(() => null),
        holding: Number(balance) / 10 ** info.decimals,
      });
    }

    const { decisions, approvals } = schema;
    const [rows, pending] = await Promise.all([
      db
        .select({
          event: decisions.event,
          verdict: decisions.verdict,
          failedCheck: decisions.failedCheck,
          txId: decisions.txId,
          txStatus: decisions.txStatus,
          createdAt: decisions.createdAt,
        })
        .from(decisions),
      db.select({ id: approvals.id }).from(approvals).where(eq(approvals.status, "pending")),
    ]);

    const value = overallMetrics({ swaps, limits, decisions: rows, pendingAsks: pending.length, tokens, vaultSince });
    cache = { at: Date.now(), value };
    return { metrics: value };
  });
};
