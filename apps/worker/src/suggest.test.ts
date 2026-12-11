import { ruleKeyOf, suggestRules, type PricePoint } from "@alter/core";
import { createTestDatabase, schema, type TestDatabase } from "@alter/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseSuggestIntervalMs, refreshSuggestions, SUGGEST_MAX_TOKENS, SUGGEST_STALE_MS, SUGGEST_TTL_MS, tokensFor, type SuggestDeps } from "./suggest.js";

const H = 3_600_000;
const NOW = new Date("2026-12-01T00:00:00Z");
const SAUCE = "0x00000000000000000000000000000000000000a1";
const OTHER_TOKEN = "0x00000000000000000000000000000000000000a2";
const OWNER = "0x00000000000000000000000000000000000000d1";
const OWNER2 = "0x00000000000000000000000000000000000000d2";
const LISTED = [{ tokenId: SAUCE, symbol: "tAAPL", name: "Test AAPL" }];

/** 30 days of daily 6% dips that recover 2% above the day before: a buy-the-dip rule wins every time. */
function dips(end = NOW.getTime()): PricePoint[] {
  const days = 30;
  const t0 = end - days * 24 * H;
  const out: PricePoint[] = [];
  for (let d = 0; d < days; d++) {
    const base = 1.02 ** d;
    out.push({ at: new Date(t0 + d * 24 * H).toISOString(), price: base });
    for (let h = 1; h < 24; h++) out.push({ at: new Date(t0 + (d * 24 + h) * H).toISOString(), price: base * 0.94 + ((base * 1.02 - base * 0.94) * (h - 1)) / 22 });
  }
  return out;
}
const flat = (): PricePoint[] => Array.from({ length: 24 * 30 }, (_, i) => ({ at: new Date(NOW.getTime() - (24 * 30 - i) * H).toISOString(), price: 1 }));

describe("tokensFor", () => {
  it("takes the Charter's tokens first, then the listed ones, less banned ones, at most 8", () => {
    const first = "0x00000000000000000000000000000000000000B0";
    const t = tokensFor({ allowedTokens: [first, SAUCE], bannedTokens: [OTHER_TOKEN] }, [...LISTED, { tokenId: OTHER_TOKEN, symbol: "x", name: "x" }]);
    expect(t[0]).toBe(first.toLowerCase());
    expect(t).toContain(SAUCE);
    expect(t).not.toContain(OTHER_TOKEN);
    expect(new Set(t).size).toBe(t.length);
    expect(tokensFor({ allowedTokens: Array.from({ length: 20 }, (_, i) => `0x${(9000 + i).toString(16).padStart(40, "0")}`), bannedTokens: [] })).toHaveLength(SUGGEST_MAX_TOKENS);
    expect(tokensFor(null, LISTED)).toContain(SAUCE);
    // No TEST_STOCKS and no Charter: nothing to look at.
    expect(tokensFor(null)).toEqual([]);
  });
});

describe("parseSuggestIntervalMs", () => {
  it("defaults to 10 minutes, takes 0 as off, and refuses tiny values", () => {
    expect(parseSuggestIntervalMs(undefined)).toBe(600_000);
    expect(parseSuggestIntervalMs("0")).toBe(0);
    expect(parseSuggestIntervalMs("120000")).toBe(120_000);
    expect(parseSuggestIntervalMs("5")).toBe(600_000);
    expect(parseSuggestIntervalMs("nope")).toBe(600_000);
  });
});

describe("refreshSuggestions", () => {
  let db: TestDatabase;
  let logs: string[];
  let reads: string[];
  let series: Record<string, PricePoint[] | Error>;
  let clock: Date;

  beforeEach(async () => {
    db = await createTestDatabase();
    logs = [];
    reads = [];
    clock = NOW;
    // SAUCE dips and recovers; every other token is flat.
    series = { [SAUCE]: dips() };
  });
  afterEach(async () => {
    await db.drop();
  });

  const deps = (): SuggestDeps => ({
    db: db.db,
    listed: LISTED,
    now: () => clock,
    log: (m) => logs.push(m),
    readPrices: async (tokenId) => {
      reads.push(tokenId);
      const s = series[tokenId] ?? flat();
      if (s instanceof Error) throw s;
      return s;
    },
  });

  async function addOwner(owner: string, charter?: { allowed?: string[]; banned?: string[]; maxTrade?: number }) {
    await db.db.insert(schema.vaults).values({ ownerAccountId: owner, ownerEvm: `0x${owner.replace(/\D/g, "").padStart(40, "0")}`, contractId: "0x01", address: "0x01", deployTx: "0x1" });
    if (charter) {
      await db.db.insert(schema.charters).values({
        ownerAccountId: owner,
        version: 1,
        hash: "h",
        statement: "s",
        allowedTokens: charter.allowed ?? [],
        bannedTokens: charter.banned ?? [],
        maxTradeAmount: charter.maxTrade ?? 4,
        dailyCapAmount: 20,
        maxSlippageBps: 100,
      });
    }
  }
  const pending = (owner = OWNER) =>
    db.db.select().from(schema.suggestions).where(eq(schema.suggestions.ownerAccountId, owner)).then((rows) => rows.filter((r) => r.status === "pending"));

  it("does nothing with no vaults", async () => {
    expect(await refreshSuggestions(deps())).toEqual({ owners: 0, found: 0, failed: [] });
  });

  it("stores the best rule found in a token's prices, sized from the Charter", async () => {
    await addOwner(OWNER, { maxTrade: 4 });
    const out = await refreshSuggestions(deps());
    expect(out).toMatchObject({ owners: 1, found: 1, failed: [] });
    const [s] = await pending();
    expect(s).toMatchObject({ tokenId: SAUCE, side: "buy", status: "pending", cardId: null });
    expect(s!.action).toEqual({ tokenOut: SAUCE, sizeAmount: 0.001 });
    expect(s!.ruleKey).toBe(ruleKeyOf(s!));
    expect(s!.evidence.winRate).toBe(1);
    expect(s!.expiresAt.getTime()).toBe(NOW.getTime() + SUGGEST_TTL_MS);
    const [run] = await db.db.select().from(schema.suggestionRuns);
    expect(run).toMatchObject({ ownerAccountId: OWNER, detail: { found: 1, failed: [] } });
  });

  it("reads each token's prices once for all owners", async () => {
    await addOwner(OWNER);
    await addOwner(OWNER2);
    await refreshSuggestions(deps());
    expect(reads.filter((t) => t === SAUCE)).toHaveLength(1);
    expect(await pending(OWNER2)).toHaveLength(1);
  });

  it("leaves an owner alone until the last look is 6 hours old", async () => {
    await addOwner(OWNER);
    await refreshSuggestions(deps());
    reads = [];
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS - 60_000);
    expect((await refreshSuggestions(deps())).owners).toBe(0);
    expect(reads).toEqual([]);
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS + 60_000);
    expect((await refreshSuggestions(deps())).owners).toBe(1);
  });

  it("updates a rule found again instead of adding a second row", async () => {
    await addOwner(OWNER);
    await refreshSuggestions(deps());
    const [first] = await pending();
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS + 1);
    await refreshSuggestions(deps());
    const rows = await pending();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(first!.id);
    expect(rows[0]!.refreshedAt.getTime()).toBe(clock.getTime());
  });

  it("expires a rule that no longer qualifies", async () => {
    await addOwner(OWNER);
    await refreshSuggestions(deps());
    series[SAUCE] = flat();
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS + 1);
    await refreshSuggestions(deps());
    expect(await pending()).toEqual([]);
    const [row] = await db.db.select().from(schema.suggestions);
    expect(row).toMatchObject({ status: "expired" });
  });

  it("keeps a token's suggestion when its prices fail to load, and says so", async () => {
    await addOwner(OWNER);
    await refreshSuggestions(deps());
    series[SAUCE] = new Error("rpc down");
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS + 1);
    const out = await refreshSuggestions(deps());
    expect(out.failed).toEqual([SAUCE]);
    expect(await pending()).toHaveLength(1);
    expect(logs.some((l) => l.includes(`could not read prices of ${SAUCE}`))).toBe(true);
  });

  it("does not offer a rule the owner dismissed, or one already on as a card", async () => {
    await addOwner(OWNER);
    await refreshSuggestions(deps());
    const [s] = await pending();
    await db.db.update(schema.suggestions).set({ status: "dismissed", decidedAt: NOW }).where(eq(schema.suggestions.id, s!.id));
    clock = new Date(NOW.getTime() + SUGGEST_STALE_MS + 1);
    await refreshSuggestions(deps());
    expect(await pending()).toEqual([]);

    // Another owner already runs the same rule as a card.
    const [rule] = suggestRules(SAUCE, dips(), { maxTradeAmount: 4 });
    await addOwner(OWNER2, { maxTrade: 4 });
    await db.db.insert(schema.cards).values({ ownerAccountId: OWNER2, sourceText: "mine", conditions: rule!.conditions, action: rule!.action, status: "armed" });
    await refreshSuggestions(deps());
    expect(await pending(OWNER2)).toEqual([]);
  });

  it("never suggests a token the Charter bans", async () => {
    await addOwner(OWNER, { banned: [SAUCE] });
    await refreshSuggestions(deps());
    expect(reads).not.toContain(SAUCE);
    expect(await pending()).toEqual([]);
  });
});
