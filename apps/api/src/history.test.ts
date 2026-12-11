import { schema, createTestDatabase, type TestDatabase } from "@alter/db";
import type { VaultEvent, VaultEventStore } from "@alter/chain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vaultScanOptions } from "./chain.js";
import type { HistoryResult } from "./deps.js";
import { withRecordedPrices } from "./history.js";
import { tokenAddr } from "./test/helpers.js";

/** An in-memory event store: nothing here touches the database or the network. */
function memoryStore(): VaultEventStore {
  const last = new Map<string, bigint>();
  const events = new Map<string, VaultEvent[]>();
  return {
    lastBlock: async (v) => last.get(v.toLowerCase()) ?? null,
    save: async (v, e, b) => {
      last.set(v.toLowerCase(), b);
      events.set(v.toLowerCase(), e);
    },
    load: async (v) => events.get(v.toLowerCase()) ?? [],
  };
}

const VAULT = tokenAddr(0x7a01);
const TOKEN = tokenAddr(0x7a02);
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.db.insert(schema.vaults).values({
    ownerAccountId: tokenAddr(1),
    ownerEvm: tokenAddr(1),
    contractId: VAULT,
    address: VAULT,
    deployTx: "0x" + "1".repeat(64),
    deployBlock: 1234n,
  });
});
afterAll(() => db.close());

describe("vaultScanOptions", () => {
  it("gives the store and the vault's deploy block, and reuses the one store", async () => {
    const store = memoryStore();
    const scan = vaultScanOptions(db.db, store);
    const a = await scan(VAULT as `0x${string}`);
    const b = await scan(VAULT.toUpperCase().replace("0X", "0x") as `0x${string}`);
    expect(a.fromBlock).toBe(1234n);
    expect(a.store).toBe(store);
    expect(b.store).toBe(a.store);
  });

  it("leaves fromBlock out for a vault with no stored deploy block", async () => {
    const scan = vaultScanOptions(db.db, memoryStore());
    expect((await scan(tokenAddr(0x7a99) as `0x${string}`)).fromBlock).toBeUndefined();
  });

  it("builds one store per database handle, not one per read", async () => {
    const scan = vaultScanOptions(db.db);
    const again = vaultScanOptions(db.db);
    expect((await scan(VAULT as `0x${string}`)).store).toBe((await again(VAULT as `0x${string}`)).store);
  });
});

describe("withRecordedPrices", () => {
  const history = (series: { at: string; price: number }[]): HistoryResult => ({
    source: "live",
    trades: [],
    pricesByToken: { [TOKEN]: series },
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-01-02T00:00:00.000Z",
  });
  const fallback = [
    { at: "2026-01-01T01:00:00.000Z", price: 1 },
    { at: "2026-01-01T02:00:00.000Z", price: 2 },
  ];

  it("keeps the log-read series when fewer than two points were recorded", async () => {
    const h = history(fallback);
    expect((await withRecordedPrices(db.db, h)).pricesByToken[TOKEN]).toEqual(fallback);
    await db.db.insert(schema.pricePoints).values({ tokenId: TOKEN, price: 9, reserveEth: "1", reserveToken: "1", at: new Date("2026-01-01T03:00:00Z") });
    expect((await withRecordedPrices(db.db, h)).pricesByToken[TOKEN]).toEqual(fallback);
  });

  it("uses the recorded points, inside the period, once there are two or more", async () => {
    await db.db.insert(schema.pricePoints).values([
      { tokenId: TOKEN, price: 10, reserveEth: "1", reserveToken: "1", at: new Date("2026-01-01T04:00:00Z") },
      { tokenId: TOKEN, price: 11, reserveEth: "1", reserveToken: "1", at: new Date("2026-02-01T00:00:00Z") },
    ]);
    const out = await withRecordedPrices(db.db, history(fallback));
    expect(out.pricesByToken[TOKEN]!.map((p) => p.price)).toEqual([9, 10]);
  });
});
