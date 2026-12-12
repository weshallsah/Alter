// Acceptance test, docs/exits/contract.md §9 stage 6 (exit-sources): §4.1 "Defaults: … defaultSyncMoves() (never
// syncLogsCached)". exit-moves.js is mocked, so no chain is read; the other sources are the usual fakes.
// Red until stage 6 (readExits and its defaults).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCharter, addVault, exitApp, type ExitApp } from "./test/exit-app.js";
import { signIn, testAccount, TOKEN } from "./test/helpers.js";

const moves = vi.hoisted(() => ({ calls: [] as [string, ReadonlySet<string>][], made: 0 }));
vi.mock("./exit-moves.js", async (orig) => ({
  ...(await orig<object>()),
  defaultSyncMoves: () => {
    moves.made += 1;
    return async (token: string, own: ReadonlySet<string>) => {
      moves.calls.push([token, own]);
      return [];
    };
  },
}));

const alice = testAccount("exit-sources-alice");
let x: ExitApp;

beforeEach(() => {
  moves.calls = [];
  moves.made = 0;
});
afterEach(async () => {
  await x.close();
});

describe("ExitSources defaults", () => {
  it("the default syncMoves is defaultSyncMoves, not syncLogsCached", async () => {
    x = await exitApp({}, { exits: true, omitSources: ["syncMoves"] });
    const cookie = await signIn(x.app, alice);
    const vault = await addVault(x, alice);
    await addCharter(x, alice.accountId);
    x.world.events.set(vault, [{ kind: "swapped", blockNumber: 1n, logIndex: 0, txHash: `0x${"ab".repeat(32)}`, tokenOut: TOKEN, amountIn: 10n ** 18n, amountOut: 1000n }]);
    x.world.balances.set(vault, new Map([[TOKEN, 1000n]]));
    x.world.pools.set(TOKEN, { ethReserve: 100, tokenReserve: 100_000, symbol: "tAAPL", decimals: 0 });

    const res = await x.app.inject({ method: "GET", url: "/exits", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().plans).toHaveLength(1);
    expect(moves.made).toBeGreaterThan(0);
    // Called for the token with this vault's own hashes, lower case.
    expect(moves.calls).toHaveLength(1);
    expect(moves.calls[0]![0]).toBe(TOKEN);
    expect([...moves.calls[0]![1]]).toEqual([`0x${"ab".repeat(32)}`]);
    // The fake world's syncMoves was left out, so it was never asked.
    expect(x.world.syncCalls).toEqual([]);
  });
});
