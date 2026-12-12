import { afterEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./testing.js";
import { createDbVaultEventStore, readRecordedPrices, type StoredVaultEvent } from "./vault-store.js";
import { pricePoints, vaults } from "./schema.js";

const VAULT = "0x00000000000000000000000000000000000000b0";
const OTHER = "0x00000000000000000000000000000000000000b1";
const TOKEN = "0x1234567890abcdef1234567890abcdef12345678";

const ev = (blockNumber: bigint, logIndex: number, over: Partial<StoredVaultEvent> = {}): StoredVaultEvent => ({
  vault: VAULT,
  blockNumber,
  logIndex,
  txHash: `0xtx${blockNumber}-${logIndex}`,
  kind: "swapped",
  args: { tokenOut: TOKEN, amountIn: "100000000000000", amountOut: "3000000", byOwner: false },
  ...over,
});

let t: TestDatabase | undefined;
afterEach(async () => {
  await t?.drop();
  t = undefined;
});

describe("migration 0019", () => {
  it("adds vaults.deploy_block (nullable), vault_scans and the unique vault_events position", async () => {
    t = await createTestDatabase();
    const col = await t.pool.query(`SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'vaults' AND column_name = 'deploy_block'`);
    expect(col.rows).toEqual([{ is_nullable: "YES", data_type: "bigint" }]);
    const tables = await t.pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
    expect(tables.rows.map((r) => r.table_name)).toEqual(expect.arrayContaining(["vault_scans", "vault_events"]));
    const idx = await t.pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'vault_events_position'`);
    expect(idx.rows[0].indexdef).toMatch(/UNIQUE.*\(vault, block_number, log_index\)/);
  });

  it("stores a vault's deploy block as a bigint", async () => {
    t = await createTestDatabase();
    await t.db.insert(vaults).values({ ownerAccountId: "0xa", ownerEvm: "0xa", contractId: VAULT, address: VAULT, deployTx: "0x1", deployBlock: 41_234_567n });
    const [row] = await t.db.select({ b: vaults.deployBlock }).from(vaults);
    expect(row!.b).toBe(41_234_567n);
  });
});

describe("createDbVaultEventStore", () => {
  it("has no last block until something is saved, then returns it", async () => {
    t = await createTestDatabase();
    const store = createDbVaultEventStore(t.db);
    expect(await store.lastBlock(VAULT)).toBeNull();
    await store.save(VAULT, [], 500n);
    expect(await store.lastBlock(VAULT)).toBe(500n);
    expect(await store.lastBlock(VAULT.toUpperCase().replace("0X", "0x"))).toBe(500n);
    expect(await store.lastBlock(OTHER)).toBeNull();
  });

  it("saves events with their bigint-as-string args and loads them oldest first, per vault", async () => {
    t = await createTestDatabase();
    const store = createDbVaultEventStore(t.db);
    await store.save(VAULT, [ev(20n, 1), ev(10n, 0, { kind: "allowed", args: { token: TOKEN, allowed: true } }), ev(20n, 0)], 30n);
    await store.save(OTHER, [ev(5n, 0, { vault: OTHER })], 30n);
    const loaded = await store.load(VAULT);
    expect(loaded.map((e) => [e.blockNumber, e.logIndex, e.kind])).toEqual([[10n, 0, "allowed"], [20n, 0, "swapped"], [20n, 1, "swapped"]]);
    expect(loaded[1]!.args).toEqual({ tokenOut: TOKEN, amountIn: "100000000000000", amountOut: "3000000", byOwner: false });
    expect(await store.load(OTHER)).toHaveLength(1);
  });

  it("is idempotent: saving the same (block, logIndex) again leaves one row", async () => {
    t = await createTestDatabase();
    const store = createDbVaultEventStore(t.db);
    await store.save(VAULT, [ev(10n, 0), ev(11n, 0)], 20n);
    await store.save(VAULT, [ev(10n, 0), ev(11n, 0), ev(12n, 0)], 25n);
    await store.save(VAULT, [ev(12n, 0)], 25n);
    expect((await store.load(VAULT)).map((e) => e.blockNumber)).toEqual([10n, 11n, 12n]);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM vault_events`)).rows[0].n).toBe(3);
  });

  it("replaces an event re-read at the same position with different content (a reorg), and drops one that vanished from the re-scanned range", async () => {
    t = await createTestDatabase();
    const store = createDbVaultEventStore(t.db);
    await store.save(VAULT, [ev(10n, 0), ev(98n, 0), ev(99n, 0)], 100n);
    await store.save(VAULT, [ev(99n, 0, { txHash: "0xreorged" })], 103n, 96n);
    const loaded = await store.load(VAULT);
    expect(loaded.map((e) => [e.blockNumber, e.txHash])).toEqual([[10n, "0xtx10-0"], [99n, "0xreorged"]]);
    // Without fromBlock nothing is deleted.
    await store.save(VAULT, [], 110n);
    expect(await store.load(VAULT)).toHaveLength(2);
    // An empty re-scan with fromBlock clears its range only.
    await store.save(VAULT, [], 120n, 50n);
    expect((await store.load(VAULT)).map((e) => e.blockNumber)).toEqual([10n]);
  });

  it("saves events and the last block atomically: a failing batch changes neither", async () => {
    t = await createTestDatabase();
    const store = createDbVaultEventStore(t.db);
    await store.save(VAULT, [ev(1n, 0)], 5n);
    // A kind outside the enum fails the insert (CHECK-less text column accepts it, so break it with a NULL tx hash instead).
    await expect(store.save(VAULT, [ev(6n, 0), { ...ev(7n, 0), txHash: null as unknown as string }], 9n)).rejects.toThrow();
    expect(await store.lastBlock(VAULT)).toBe(5n);
    expect(await store.load(VAULT)).toHaveLength(1);
  });
});

describe("readRecordedPrices", () => {
  it("returns a token's recorded prices oldest first inside the range, as {t, price}", async () => {
    t = await createTestDatabase();
    const row = (token: string, price: number, at: string) => ({ tokenId: token, price, reserveEth: "1", reserveToken: "1", at: new Date(at) });
    await t.db.insert(pricePoints).values([
      row(TOKEN, 3, "2026-12-01T12:00:00Z"),
      row(TOKEN, 1, "2026-12-01T10:00:00Z"),
      row(TOKEN, 2, "2026-12-01T11:00:00Z"),
      row("0x00000000000000000000000000000000000000ff", 9, "2026-12-01T11:00:00Z"),
    ]);
    expect(await readRecordedPrices(t.db, TOKEN)).toEqual([
      { t: "2026-12-01T10:00:00.000Z", price: 1 },
      { t: "2026-12-01T11:00:00.000Z", price: 2 },
      { t: "2026-12-01T12:00:00.000Z", price: 3 },
    ]);
    expect(await readRecordedPrices(t.db, TOKEN.toUpperCase().replace("0X", "0x"), { from: new Date("2026-12-01T10:30:00Z"), to: new Date("2026-12-01T11:30:00Z") })).toEqual([
      { t: "2026-12-01T11:00:00.000Z", price: 2 },
    ]);
    expect(await readRecordedPrices(t.db, "0x00000000000000000000000000000000000000ee")).toEqual([]);
  });
});
