// Synthetic exit-plan fixtures, docs/exits/contract.md §8. Token T, symbol tTEST; events at (block, logIndex).
import type { ExitVaultEvent, MovePoint } from "../../exits.js";

export const T = "0x00000000000000000000000000000000000000aa";
export const T_UPPER = "0x00000000000000000000000000000000000000AA";
export const SYM = "tTEST";

const h = (b: number, i: number) => `0x${b.toString(16).padStart(32, "0")}${i.toString(16).padStart(32, "0")}`;

export const swapped = (block: number, logIndex: number, amountIn: bigint, amountOut: bigint, token = T): ExitVaultEvent => ({
  kind: "swapped",
  blockNumber: BigInt(block),
  logIndex,
  txHash: h(block, logIndex),
  tokenOut: token,
  amountIn,
  amountOut,
});
export const sold = (block: number, logIndex: number, amountIn: bigint, ethOut: bigint, token = T): ExitVaultEvent => ({
  kind: "sold",
  blockNumber: BigInt(block),
  logIndex,
  txHash: h(block, logIndex),
  tokenIn: token,
  amountIn,
  ethOut,
});
export const withdrawn = (block: number, logIndex: number, amount: bigint, token = T): ExitVaultEvent => ({
  kind: "withdrawn",
  blockNumber: BigInt(block),
  logIndex,
  txHash: h(block, logIndex),
  token,
  amount,
});

/** Decimals 0. Lots [{1 unit, 4 wei}, {2 units, 7 wei}], fifo 3, cost 11, avgCostWeiPerWhole 3. */
export const S_FIFO: ExitVaultEvent[] = [swapped(1, 0, 10n, 3n), swapped(2, 0, 7n, 2n), sold(3, 0, 2n, 9n)];
/** S-FIFO + a withdrawal of 1: lots [{2, 7}]. */
export const S_WD: ExitVaultEvent[] = [...S_FIFO, withdrawn(4, 0, 1n)];
/** Sells 6 of 5 known units: fifo 0. */
export const S_OVERSELL: ExitVaultEvent[] = [swapped(1, 0, 10n, 3n), swapped(2, 0, 7n, 2n), sold(5, 0, 6n, 1n)];
/** Shares 10, 50, 20; the 1000 sell is larger than the holding and is left out. */
export const S_SHARE: ExitVaultEvent[] = [
  swapped(1, 0, 10n ** 18n, 1000n),
  sold(2, 0, 100n, 1n),
  swapped(3, 0, 10n ** 17n, 100n),
  sold(4, 0, 500n, 1n),
  sold(5, 0, 100n, 1n),
  sold(6, 0, 1000n, 1n),
];
/** S-SHARE events (1)–(4): shares 10 and 50; held 500 at avg 0.001 ETH. */
export const S_SHARE_4: ExitVaultEvent[] = S_SHARE.slice(0, 4);
export const S_SHARE_WD: ExitVaultEvent[] = [swapped(1, 0, 10n ** 18n, 1000n), withdrawn(2, 0, 500n), sold(3, 0, 100n, 1n)];

/** Decimals 0: 1 ETH → 1000 units (avg 0.001 ETH a token). */
export const S_PLAN_EVENTS: ExitVaultEvent[] = [swapped(1, 0, 10n ** 18n, 1000n)];
export const S_PLAN_POOL = { ethReserve: 100, tokenReserve: 100_000 };
export const S_PLAN_CHARTER = { bannedTokens: [] as string[], maxTradeAmount: 1, maxSlippageBps: 100 };

/** Decimals 8, charter null, pool {13, 100}: avg 0.13 ETH a token. */
export const S_SMALL_POOL = { ethReserve: 13, tokenReserve: 100 };
export const S_SMALL: ExitVaultEvent[] = [swapped(1, 0, 130_000_000_000_000n, 100_000n)];
export const S_DUST: ExitVaultEvent[] = [swapped(1, 0, 78_000_000_000_000n, 60_000n)];
export const S_TINY: ExitVaultEvent[] = [swapped(1, 0, 39_000_000_000_000n, 30_000n)];
/** S-DUST's holding in a pool under 0.1 token deep (spot 0.13): selling all of it would slip over 1% (§2.10 step 4.4). */
export const S_DUST_THIN_POOL = { ethReserve: 0.0091, tokenReserve: 0.07 };
export const S_DUST_THIN_CHARTER = { bannedTokens: [] as string[], maxTradeAmount: 1, maxSlippageBps: 100 };

// ---------- moves ----------

const M_T0 = Date.parse("2026-01-01T00:00:00Z");
const W = 4 * 3_600_000;
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Window k: A at +4h·k+10 min repeats the previous price (hash null); B at +20 min is A × 1.02 (others);
 * windows < ownWindows also get C at +30 min, B × 1.10, an own trade with an upper-case hash.
 */
export function movesFixture(windows: number, ownWindows = 4): MovePoint[] {
  const out: MovePoint[] = [];
  let prev = 100;
  for (let k = 0; k < windows; k++) {
    const a = prev;
    out.push({ at: iso(M_T0 + W * k + 10 * MIN), price: a, txHash: null });
    const b = a * 1.02;
    out.push({ at: iso(M_T0 + W * k + 20 * MIN), price: b, txHash: `0xo${k}` });
    prev = b;
    if (k < ownWindows) {
      const c = b * 1.1;
      out.push({ at: iso(M_T0 + W * k + 30 * MIN), price: c, txHash: `0xOWN${k}` });
      prev = c;
    }
  }
  return out;
}
export const M6 = movesFixture(6);
export const M5 = movesFixture(5);
/** The own set: lower-case hashes of this vault's trades. */
export const M_OWN = new Set(["0xown0", "0xown1", "0xown2", "0xown3"]);
/** 6 windows, each with others steps 100 → 102 → 100: every window's move is 0. */
export const M0: MovePoint[] = Array.from({ length: 6 }, (_, k) => [
  { at: iso(M_T0 + W * k + 10 * MIN), price: 100, txHash: `0xa${k}` },
  { at: iso(M_T0 + W * k + 20 * MIN), price: 102, txHash: `0xb${k}` },
  { at: iso(M_T0 + W * k + 30 * MIN), price: 100, txHash: `0xc${k}` },
]).flat();
