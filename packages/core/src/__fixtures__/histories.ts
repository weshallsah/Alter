import type { PricePoint, Trade } from "../schemas.js";

// Test histories built in code. Nothing here is real chain data.
//
// The shape copies what the pool really shows: another trader's swap moves
// the price, the owner buys 20 seconds later (which lifts the price a little
// and adds a price point of its own), and the other trader swaps back.

export const TOKEN_A = "0x0000000000000000000000000000000000120f46";
export const TOKEN_B = "0x00000000000000000000000000000000000b2ad5";
/** ETH per token before anything moves. */
export const BASE_PRICE = 0.05;
/** How much the owner's own buy lifts the pool price. */
const BUY_IMPACT = 1.0005;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const BUY_DELAY_MIN = 1 / 3;

export interface History {
  trades: Trade[];
  prices: PricePoint[];
}

/** ISO time `min` minutes after the start of the fixture. */
export const at = (min: number) => new Date(T0 + Math.round(min * 60_000)).toISOString();
const txId = (_account: string, min: number) => `0xtx-${Math.round((T0 + min * 60_000) / 1000)}`;

const buy = (token: string, min: number, size: number, price: number): Trade => ({
  ts: at(min),
  tokenIn: "ETH",
  tokenOut: token,
  amountIn: size,
  amountOut: size / price,
  txId: txId("0x00000000000000000000000000000000000003e9", min),
});

/** A sell of `qty` tokens at `price` ETH per token. */
export const sell = (token: string, min: number, qty: number, price: number): Trade => ({
  ts: at(min),
  tokenIn: token,
  tokenOut: "ETH",
  amountIn: qty,
  amountOut: qty * price,
  txId: txId("0x00000000000000000000000000000000000003e9", min),
});

export const merge = (...parts: History[]): History => ({
  trades: parts.flatMap((p) => p.trades),
  prices: parts.flatMap((p) => p.prices),
});

/**
 * One cycle per entry of `drops`, `cycleMin` apart: at minute t the price
 * falls `drop` percent from the base (another trader sells), at t + 20 s the
 * owner buys at the dipped price, at t + 2 min the price is back at the base.
 * `bought: false` leaves the owner's buy out (a dip nobody bought).
 */
export function dipHistory(o: {
  token?: string;
  drops: number[];
  sizes?: number[];
  cycleMin?: number;
  startMin?: number;
  bought?: boolean;
}): History {
  const token = o.token ?? TOKEN_A;
  const start = o.startMin ?? 0;
  const trades: Trade[] = [];
  const prices: PricePoint[] = start === 0 ? [{ at: at(-30), price: BASE_PRICE }] : [];
  o.drops.forEach((drop, i) => {
    const t = start + i * (o.cycleMin ?? 4);
    const dipped = BASE_PRICE * (1 - drop / 100);
    prices.push({ at: at(t), price: dipped });
    if (o.bought !== false) {
      trades.push(buy(token, t + BUY_DELAY_MIN, o.sizes?.[i] ?? 2, dipped));
      prices.push({ at: at(t + BUY_DELAY_MIN), price: dipped * BUY_IMPACT });
    }
    prices.push({ at: at(t + 2), price: BASE_PRICE });
  });
  return { trades, prices };
}

/** Buys with no dip before them: the owner buys at the base price, which lifts it a little; it comes back 2 minutes later. */
export function flatBuys(mins: number[], token = TOKEN_A): History {
  return {
    trades: mins.map((m) => buy(token, m, 2, BASE_PRICE)),
    prices: mins.flatMap((m) => [
      { at: at(m), price: BASE_PRICE * BUY_IMPACT },
      { at: at(m + 2), price: BASE_PRICE },
    ]),
  };
}

const CLEAR_DROPS = [0.5, 0.6, 0.7, 0.6, 0.55, 0.65, 0.6, 0.6, 0.62, 0.58, 0.6, 0.61];
const CLEAR_SIZES = [2, 2, 1.5, 2, 3, 2, 2, 2.5, 2, 1, 2, 2];

/** 12 buys, 4 minutes apart, each 20 s after a drop of about 0.6%. Medians: dip -0.6, size 2, gap 4. */
export const clearHabit = (token = TOKEN_A): History => dipHistory({ token, drops: CLEAR_DROPS, sizes: CLEAR_SIZES });

/** Only 4 dip buys: below the minimum. */
export const fourDipBuys = (): History => dipHistory({ drops: [0.6, 0.6, 0.6, 0.6] });

/** The clear habit, then 2 dips the owner did not buy (minutes 60, 70) and 3 buys with no dip (minutes 80, 90, 100). */
export const mixedHistory = (): History =>
  merge(clearHabit(), dipHistory({ drops: [0.6, 0.6], startMin: 60, cycleMin: 10, bought: false }), flatBuys([80, 90, 100]));

/**
 * 10 buys at uneven times in a rising market. Before each buy another trader
 * pushes the price up 0.4% to 1%; afterwards it slips 0.2%. The price just
 * before every buy is the highest so far, so no window shows a dip.
 */
export function noHabitHistory(token = TOKEN_B): History {
  let seed = 12345;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const trades: Trade[] = [];
  let price = BASE_PRICE;
  const prices: PricePoint[] = [{ at: at(-30), price }];
  let t = 0;
  for (let i = 0; i < 10; i++) {
    t += 3 + Math.floor(rand() * 15);
    price *= 1 + (0.4 + rand() * 0.6) / 100;
    prices.push({ at: at(t), price });
    trades.push(buy(token, t + BUY_DELAY_MIN, 1 + Math.floor(rand() * 4), price));
    price *= BUY_IMPACT;
    prices.push({ at: at(t + BUY_DELAY_MIN), price });
    price *= 0.998;
    prices.push({ at: at(t + 2), price });
  }
  return { trades, prices };
}

/**
 * 6 buys, 20 minutes apart, each after the price slid in three steps of 0.15%
 * two minutes apart (0.45% in all). A 1-minute window sees only the last step.
 */
export function slowDipHistory(token = TOKEN_A): History {
  const trades: Trade[] = [];
  const prices: PricePoint[] = [{ at: at(-30), price: BASE_PRICE }];
  for (let i = 0; i < 6; i++) {
    const t = i * 20;
    let price = BASE_PRICE;
    for (const step of [0, 2, 4]) {
      price *= 0.9985;
      prices.push({ at: at(t + step), price });
    }
    trades.push(buy(token, t + 4 + BUY_DELAY_MIN, 2, price));
    prices.push({ at: at(t + 4 + BUY_DELAY_MIN), price: price * BUY_IMPACT });
    prices.push({ at: at(t + 8), price: BASE_PRICE });
  }
  return { trades, prices };
}
