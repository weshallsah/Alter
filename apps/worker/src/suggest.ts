import {
  compareSuggestions,
  normalizeTokenId,
  type ListedToken,
  ruleKeyOf,
  suggestRules,
  type PricePoint,
  type SuggestedRule,
} from "@alter/core";
import { schema, type Db } from "@alter/db";
import { and, desc, eq, gt, inArray, lt, notInArray } from "drizzle-orm";

// The worker's second job: for every owner with a vault, look for trading rules in the prices of the tokens
// they could trade, and keep the best few as suggestions (see docs/app/suggestions.md). Only the owner can
// turn one into a card; nothing here trades.

const { cards, charters, suggestionRuns, suggestions, vaults } = schema;

const DAY_MS = 86_400_000;
/** An owner is looked at again after this long. */
export const SUGGEST_STALE_MS = 6 * 3_600_000;
/** How often the worker checks for owners due a look. */
export const SUGGEST_CHECK_MS = 10 * 60_000;
/** Days of prices each rule is tried on. */
export const SUGGEST_PRICE_DAYS = 30;
/** Most tokens looked at per owner. */
export const SUGGEST_MAX_TOKENS = 8;
/** Most pending suggestions per owner. */
export const SUGGEST_MAX_PER_OWNER = 5;
/** A pending suggestion lapses after this long without being found again. */
export const SUGGEST_TTL_MS = 3 * DAY_MS;
/** A dismissed rule is not offered again for this long. */
export const SUGGEST_DISMISS_MS = 30 * DAY_MS;
/** Owners looked at per check, so one check stays short. */
export const SUGGEST_OWNERS_PER_CHECK = 20;

export interface SuggestDeps {
  db: Db;
  /** Tokens offered by name (TEST_STOCKS); the Charter's allowed tokens come first. */
  listed?: readonly ListedToken[];
  /** The token's pool prices in the range, oldest first. */
  readPrices: (tokenId: string, range: { from: Date; to: Date }) => Promise<PricePoint[]>;
  now?: () => Date;
  log?: (message: string) => void;
}

export interface SuggestSummary {
  owners: number;
  found: number;
  failed: string[];
}

/** The tokens an owner's suggestions are drawn from: the Charter's allowed ones, then the listed ones, less banned ones. */
export function tokensFor(charter: { allowedTokens: string[]; bannedTokens: string[] } | null, listed: readonly ListedToken[] = []): string[] {
  const banned = new Set((charter?.bannedTokens ?? []).map(normalizeTokenId));
  const out: string[] = [];
  for (const id of [...(charter?.allowedTokens ?? []), ...listed.map((t) => t.tokenId)].map(normalizeTokenId)) {
    if (!banned.has(id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, SUGGEST_MAX_TOKENS);
}

/** Look at every owner due a look. Prices are read once per token for the whole check. */
export async function refreshSuggestions(deps: SuggestDeps): Promise<SuggestSummary> {
  const now = (deps.now ?? (() => new Date()))();
  const { db } = deps;
  const owners = (await db.select({ owner: vaults.ownerAccountId }).from(vaults)).map((r) => r.owner);
  if (!owners.length) return { owners: 0, found: 0, failed: [] };
  const fresh = new Set(
    (
      await db
        .select({ owner: suggestionRuns.ownerAccountId })
        .from(suggestionRuns)
        .where(and(inArray(suggestionRuns.ownerAccountId, owners), gt(suggestionRuns.ranAt, new Date(now.getTime() - SUGGEST_STALE_MS))))
    ).map((r) => r.owner),
  );
  const due = owners.filter((o) => !fresh.has(o)).slice(0, SUGGEST_OWNERS_PER_CHECK);

  const prices = new Map<string, Promise<PricePoint[] | null>>();
  const pricesOf = (tokenId: string) => {
    if (!prices.has(tokenId)) {
      prices.set(
        tokenId,
        deps.readPrices(tokenId, { from: new Date(now.getTime() - SUGGEST_PRICE_DAYS * DAY_MS), to: now }).catch((err) => {
          deps.log?.(`suggestions: could not read prices of ${tokenId}: ${err instanceof Error ? err.message : String(err)}`);
          return null;
        }),
      );
    }
    return prices.get(tokenId)!;
  };

  const summary: SuggestSummary = { owners: 0, found: 0, failed: [] };
  for (const owner of due) {
    try {
      const found = await refreshOwner(db, owner, now, pricesOf, deps.listed ?? []);
      summary.owners++;
      summary.found += found.found;
      for (const t of found.failed) if (!summary.failed.includes(t)) summary.failed.push(t);
    } catch (err) {
      deps.log?.(`suggestions: ${owner} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (summary.owners) deps.log?.(`suggestions: looked at ${summary.owners} owner(s), ${summary.found} suggestion(s)`);
  return summary;
}

async function refreshOwner(
  db: Db,
  owner: string,
  now: Date,
  pricesOf: (tokenId: string) => Promise<PricePoint[] | null>,
  listed: readonly ListedToken[],
): Promise<{ found: number; failed: string[] }> {
  const [charter] = await db.select().from(charters).where(eq(charters.ownerAccountId, owner)).orderBy(desc(charters.version)).limit(1);
  const tokens = tokensFor(charter ?? null, listed);

  const failed: string[] = [];
  const rules: SuggestedRule[] = [];
  for (const tokenId of tokens) {
    const series = await pricesOf(tokenId);
    if (series === null) {
      failed.push(tokenId);
      continue;
    }
    rules.push(...suggestRules(tokenId, series, { maxTradeAmount: charter?.maxTradeAmount ?? null }));
  }

  // Rules the owner already runs, or turned down lately, are not offered.
  const running = await db
    .select({ conditions: cards.conditions, action: cards.action })
    .from(cards)
    .where(and(eq(cards.ownerAccountId, owner), inArray(cards.status, ["armed", "pending_allow", "paused", "draft"])));
  const dismissed = await db
    .select({ ruleKey: suggestions.ruleKey })
    .from(suggestions)
    .where(and(eq(suggestions.ownerAccountId, owner), eq(suggestions.status, "dismissed"), gt(suggestions.decidedAt, new Date(now.getTime() - SUGGEST_DISMISS_MS))));
  const skip = new Set([...running.map((c) => ruleKeyOf(c)), ...dismissed.map((d) => d.ruleKey)]);
  const kept = rules.filter((r) => !skip.has(r.ruleKey)).sort(compareSuggestions).slice(0, SUGGEST_MAX_PER_OWNER);

  const expiresAt = new Date(now.getTime() + SUGGEST_TTL_MS);
  await db.transaction(async (tx) => {
    const pending = await tx
      .select({ id: suggestions.id, ruleKey: suggestions.ruleKey })
      .from(suggestions)
      .where(and(eq(suggestions.ownerAccountId, owner), eq(suggestions.status, "pending")));
    const byKey = new Map(pending.map((p) => [p.ruleKey, p.id]));
    for (const r of kept) {
      const id = byKey.get(r.ruleKey);
      if (id) {
        await tx.update(suggestions).set({ evidence: r.evidence, refreshedAt: now, expiresAt }).where(eq(suggestions.id, id));
      } else {
        await tx.insert(suggestions).values({
          ownerAccountId: owner,
          tokenId: r.action.tokenOut,
          side: r.side,
          conditions: r.conditions,
          action: r.action,
          evidence: r.evidence,
          ruleKey: r.ruleKey,
          refreshedAt: now,
          expiresAt,
        });
      }
    }
    // Pending rules not found again lapse, unless their token's prices could not be read this time.
    const keep = kept.map((r) => r.ruleKey);
    await tx
      .update(suggestions)
      .set({ status: "expired", decidedAt: now })
      .where(
        and(
          eq(suggestions.ownerAccountId, owner),
          eq(suggestions.status, "pending"),
          keep.length ? notInArray(suggestions.ruleKey, keep) : undefined,
          failed.length ? notInArray(suggestions.tokenId, failed) : undefined,
        ),
      );
    // And any whose time ran out.
    await tx
      .update(suggestions)
      .set({ status: "expired", decidedAt: now })
      .where(and(eq(suggestions.ownerAccountId, owner), eq(suggestions.status, "pending"), lt(suggestions.expiresAt, now)));
    const detail = { tokens: tokens.length, found: kept.length, failed };
    await tx
      .insert(suggestionRuns)
      .values({ ownerAccountId: owner, ranAt: now, detail })
      .onConflictDoUpdate({ target: suggestionRuns.ownerAccountId, set: { ranAt: now, detail } });
  });
  return { found: kept.length, failed };
}

/** SUGGEST_INTERVAL_MS: how often to check for owners due a look; 0 turns suggestions off. */
export function parseSuggestIntervalMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return SUGGEST_CHECK_MS;
  const n = Number(raw);
  if (n === 0) return 0;
  return Number.isFinite(n) && n >= 60_000 ? n : SUGGEST_CHECK_MS;
}
