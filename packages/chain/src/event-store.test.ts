import { beforeEach, describe, expect, it } from "vitest";
import { SCAN_OVERLAP_BLOCKS, syncVaultEvents, type VaultEvent, type VaultEventStore } from "./event-store.js";
import { clearBlockTimestampCache } from "./logs.js";
import { clearTokenCache } from "./tokens.js";
import { getVaultAllowlist, getVaultTrades } from "./vault-events.js";
import { readWallet } from "./wallet.js";
import { getHistory } from "./history.js";
import { clearPairCache } from "./market.js";
import { AGENT, fakeClient, OWNER, setEnv, TOKEN, VAULT, type FakeLog } from "./__testing__/fake-client.js";

/** An in-memory store with the semantics the Postgres one has. */
function memoryStore() {
  const events = new Map<string, VaultEvent>();
  let last: bigint | null = null;
  const saves: { n: number; lastBlock: bigint; fromBlock?: bigint }[] = [];
  const store: VaultEventStore = {
    async lastBlock() {
      return last;
    },
    async save(_v, evs, lastBlock, fromBlock) {
      if (fromBlock !== undefined) {
        const keep = new Set(evs.map((e) => `${e.blockNumber}:${e.logIndex}`));
        for (const [k, e] of events) if (e.blockNumber >= fromBlock && e.blockNumber <= lastBlock && !keep.has(k)) events.delete(k);
      }
      for (const e of evs) events.set(`${e.blockNumber}:${e.logIndex}`, e);
      last = lastBlock;
      saves.push({ n: evs.length, lastBlock, fromBlock });
    },
    async load() {
      return [...events.values()].sort((a, b) => (a.blockNumber !== b.blockNumber ? Number(a.blockNumber - b.blockNumber) : a.logIndex - b.logIndex));
    },
  };
  return { store, saves, events };
}

const allowedLog = (blockNumber: bigint, allowed = true, token = TOKEN): FakeLog => ({ address: VAULT, blockNumber, logIndex: 0, transactionHash: `0xa${blockNumber}`, eventName: "TokenAllowedSet", args: { token, allowed } });
const swapLog = (blockNumber: bigint): FakeLog => ({
  address: VAULT,
  blockNumber,
  logIndex: 1,
  transactionHash: `0xs${blockNumber}`,
  eventName: "Swapped",
  args: { caller: AGENT, tokenOut: TOKEN, amountIn: 10n ** 14n, amountOut: 3_000_000n, byOwner: false },
});
const V = VAULT as `0x${string}`;
const scanned = (c: ReturnType<typeof fakeClient>) => c.calls.filter((x) => x.method === "getLogs").map((x) => [x.args[0] as bigint, x.args[1] as bigint]);

beforeEach(() => {
  setEnv();
  clearBlockTimestampCache();
  clearTokenCache();
  clearPairCache();
});

describe("incremental scanning with a store", () => {
  it("first scan starts at the deploy block, never earlier, and saves up to the head", async () => {
    const { store, saves } = memoryStore();
    const client = fakeClient({ latest: 1000n, deployBlock: 100n, logs: [allowedLog(150n), swapLog(400n)] });
    const out = await syncVaultEvents(V, { store, client, fromBlock: 100n, maxRange: 10_000 });
    expect(out.map((e) => e.kind)).toEqual(["allowed", "swapped"]);
    expect(Math.min(...scanned(client).map((r) => Number(r[0])))).toBe(100);
    expect(saves).toEqual([{ n: 2, lastBlock: 1000n, fromBlock: 100n }]);
  });

  it("finds the deploy block itself when fromBlock is not given", async () => {
    const { store } = memoryStore();
    const client = fakeClient({ latest: 500n, deployBlock: 321n, logs: [] });
    await syncVaultEvents(V, { store, client, maxRange: 10_000 });
    expect(Math.min(...scanned(client).map((r) => Number(r[0])))).toBe(321);
  });

  it("resumes from lastBlock + 1 minus the overlap and reads only the new blocks", async () => {
    const { store } = memoryStore();
    await store.save(V, [], 900n);
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, logs: [swapLog(950n)] });
    const out = await syncVaultEvents(V, { store, client, fromBlock: 1n, maxRange: 10_000 });
    expect(scanned(client)).toEqual([[900n + 1n - SCAN_OVERLAP_BLOCKS, 1000n]]);
    expect(out).toHaveLength(1);
  });

  it("does nothing but load when the store is already at the head's overlap", async () => {
    const { store, saves } = memoryStore();
    await store.save(V, [], 1000n);
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, logs: [] });
    await syncVaultEvents(V, { store, client, fromBlock: 1n });
    // start = 1000 + 1 - 5 = 996 <= head: the overlap is re-read.
    expect(scanned(client)).toEqual([[996n, 1000n]]);
    expect(saves.at(-1)!.lastBlock).toBe(1000n);
  });

  it("never starts before the deploy block even when the overlap would", async () => {
    const { store } = memoryStore();
    await store.save(V, [], 102n);
    const client = fakeClient({ latest: 110n, deployBlock: 100n, logs: [] });
    await syncVaultEvents(V, { store, client, fromBlock: 100n });
    expect(scanned(client)[0]![0]).toBe(100n);
  });

  it("skips the chain entirely when the head is behind the start", async () => {
    const { store } = memoryStore();
    await store.save(V, [], 2000n);
    const client = fakeClient({ latest: 500n, deployBlock: 1n });
    await syncVaultEvents(V, { store, client, fromBlock: 1n, toBlock: 500n });
    // last + 1 - overlap = 1996 > head 500
    expect(scanned(client)).toEqual([]);
  });

  it("is idempotent: scanning the same range twice stores each event once", async () => {
    const { store, events } = memoryStore();
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, logs: [allowedLog(10n), swapLog(997n)] });
    await syncVaultEvents(V, { store, client, fromBlock: 1n });
    const again = await syncVaultEvents(V, { store, client, fromBlock: 1n });
    expect(events.size).toBe(2);
    expect(again).toHaveLength(2);
  });

  it("corrects a shallow reorg: an event in the overlap that vanished is dropped, a changed one replaced", async () => {
    const { store } = memoryStore();
    const first = fakeClient({ latest: 1000n, deployBlock: 1n, logs: [swapLog(997n), swapLog(999n)] });
    await syncVaultEvents(V, { store, client: first, fromBlock: 1n });
    const reorged = fakeClient({ latest: 1002n, deployBlock: 1n, logs: [{ ...swapLog(999n), transactionHash: "0xnew" }] });
    const out = await syncVaultEvents(V, { store, client: reorged, fromBlock: 1n });
    expect(out.map((e) => [e.blockNumber, e.txHash])).toEqual([[999n, "0xnew"]]);
  });
});

describe("the readers with a store", () => {
  it("getVaultAllowlist folds the stored allowed events and reads only new blocks the second time", async () => {
    const { store } = memoryStore();
    const client = fakeClient({ latest: 1000n, deployBlock: 1n, logs: [allowedLog(10n), allowedLog(20n, false)] });
    expect(await getVaultAllowlist(V, { store, client, fromBlock: 1n })).toEqual([]);
    const client2 = fakeClient({ latest: 1100n, deployBlock: 1n, logs: [allowedLog(10n), allowedLog(20n, false), allowedLog(1050n)] });
    expect(await getVaultAllowlist(V, { store, client: client2, fromBlock: 1n })).toEqual([TOKEN]);
    expect(Math.min(...scanned(client2).map((r) => Number(r[0])))).toBe(1000 + 1 - Number(SCAN_OVERLAP_BLOCKS));
  });

  it("getVaultTrades builds the same trades from stored events as from logs", async () => {
    const logs = [swapLog(40n), swapLog(60n)];
    const mk = () => fakeClient({ latest: 500n, deployBlock: 1n, tokenDecimals: 6, tokenSymbol: "T", logs });
    const direct = await getVaultTrades(V, { client: mk(), fromBlock: 1n });
    const { store } = memoryStore();
    const viaStore = await getVaultTrades(V, { client: mk(), fromBlock: 1n, store });
    expect(viaStore).toEqual(direct);
    expect(viaStore).toHaveLength(2);
  });

  it("readWallet and getHistory pass the store through", async () => {
    const { store, saves } = memoryStore();
    const client = fakeClient({
      latest: 500n,
      deployBlock: 1n,
      tokenSymbol: "T",
      tokenDecimals: 6,
      balances: { [VAULT]: 1n },
      vaultState: { owner: OWNER, agent: AGENT, paused: false, perTradeLimit: 1n, dailyCap: 2n, spentToday: 0n },
      logs: [allowedLog(10n), swapLog(40n)],
      hasPair: false,
    });
    const w = await readWallet(V, { client, store, fromBlock: 1n });
    expect(w.tokens.map((t) => t.tokenId)).toEqual([TOKEN]);
    const h = await getHistory(V, { client, store, fromBlock: 1n });
    expect(h.trades).toHaveLength(1);
    expect(saves.length).toBe(2);
  });
});
