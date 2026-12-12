// Acceptance tests, docs/watch/contract.md §12 (follow-lib), green at stage 7.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ethInForPriceRise, tokenInForPriceDrop } from "@alter/chain";
import {
  afterStep,
  ALLOWANCE_SHORT_REASON,
  anchorFor,
  anchorOf,
  resumeSession,
  type FollowSession,
  applyStep,
  followStep,
  parseFollowArgs,
  PAUSED_REASON,
  pickRealPrice,
  poolPrice,
  replay,
  withMoverLock,
  type Anchor,
  type PoolView,
  type StepInput,
} from "./follow-lib.js";

const ETH = 10n ** 18n;
/** 0.01 ETH against 500 tokens: 0.00002 ETH a token, like the test pools. */
const POOL: PoolView = { reserveEth: ETH / 100n, reserveToken: 500n * ETH };
const P0 = 0.00002;
const ANCHOR: Anchor = { session: "2026-12-14", anchorPool: P0, anchorReal: 100 };
const NOW = new Date("2026-12-14T16:00:00.000Z");
const input = (o: Partial<StepInput> = {}): StepInput => ({
  marketOpen: true,
  force: false,
  pool: POOL,
  real: { price: 100, source: "yahoo" },
  anchor: ANCHOR,
  moverEthWei: ETH / 50n, // 0.02 ETH, as the mover holds today
  moverTokenUnits: 100n * ETH,
  spentThisSessionWei: 0n,
  ...o,
});
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test("poolPrice is reserveEth / reserveToken", () => {
  close(poolPrice(POOL), P0, 1e-15);
});

test("target = anchorPool × real ÷ anchorReal; a 3% gap buys a 2% step", () => {
  const s = followStep(input({ real: { price: 103, source: "yahoo" } }));
  close(s.target!, P0 * 1.03, 1e-15);
  close(s.gapPct!, 3, 1e-6);
  assert.equal(s.action, "buy");
  assert.equal(s.stepPct, 2);
  assert.equal(s.ethIn, ethInForPriceRise(POOL.reserveEth, 2));
});

test("re-anchored at each session's first tick, kept within a session", () => {
  const same = anchorFor(ANCHOR, { session: "2026-12-14", poolPrice: 0.00003, previousClose: 120 });
  assert.equal(same, ANCHOR);
  assert.deepEqual(anchorFor(ANCHOR, { session: "2026-12-15", poolPrice: 0.00003, previousClose: 120 }), { session: "2026-12-15", anchorPool: 0.00003, anchorReal: 120 });
  assert.deepEqual(anchorFor(null, { session: "2026-12-14", poolPrice: P0, previousClose: 100 }), ANCHOR);
});

test("a step is capped at 2% either way, or at maxStepPct; |gap| < 0.25% → skip", () => {
  assert.equal(followStep(input({ real: { price: 110, source: "yahoo" } })).stepPct, 2);
  const down = followStep(input({ real: { price: 90, source: "yahoo" } }));
  assert.equal(down.action, "sell");
  assert.equal(down.stepPct, -2);
  assert.equal(down.tokenIn, tokenInForPriceDrop(POOL.reserveToken, 2));
  assert.equal(followStep(input({ real: { price: 110, source: "yahoo" }, maxStepPct: 1 })).stepPct, 1);
  const flat = followStep(input({ real: { price: 100.2, source: "yahoo" } }));
  assert.equal(flat.action, "skip");
  assert.equal(flat.reason, "within 0.25% of the target");
  assert.equal(flat.stepPct, 0);
});

test("gap catch-up: a 6% opening gap takes 3 ticks (2%, 2%, ~1.9%) with no overshoot", () => {
  let pool = POOL;
  const target = P0 * 1.06;
  const steps: number[] = [];
  for (let t = 0; t < 3; t++) {
    const s = followStep(input({ pool, real: { price: 106, source: "yahoo" } }));
    assert.equal(s.action, "buy");
    steps.push(s.stepPct);
    pool = applyStep(pool, s);
    assert.ok(poolPrice(pool) <= target * 1.0025, `tick ${t + 1} overshot: ${poolPrice(pool)} > ${target}`);
  }
  assert.equal(steps[0], 2);
  assert.equal(steps[1], 2);
  close(steps[2]!, 1.9, 0.1);
  assert.equal(followStep(input({ pool, real: { price: 106, source: "yahoo" } })).action, "skip");
});

test("floors: 0.005 ETH left, 0.002 ETH per session, tokens held, low float; out of ETH is a skip, never a throw", () => {
  const rise = { real: { price: 103, source: "yahoo" as const } };
  const ethIn = ethInForPriceRise(POOL.reserveEth, 2);
  const low = followStep(input({ ...rise, moverEthWei: 5_000_000_000_000_000n + ethIn - 1n }));
  assert.equal(low.action, "skip");
  assert.equal(low.reason, "mover ETH would fall below 0.005");
  const empty = followStep(input({ ...rise, moverEthWei: 0n }));
  assert.equal(empty.action, "skip");
  const capped = followStep(input({ ...rise, spentThisSessionWei: 2_000_000_000_000_000n - ethIn + 1n }));
  assert.equal(capped.action, "skip");
  assert.equal(capped.reason, "0.002 ETH already bought on this pool this session");
  const fall = { real: { price: 97, source: "yahoo" as const } };
  const noTokens = followStep(input({ ...fall, moverTokenUnits: 0n }));
  assert.equal(noTokens.action, "skip");
  assert.equal(noTokens.reason, "not enough tokens held");
  const need = tokenInForPriceDrop(POOL.reserveToken, 2);
  const thin = followStep(input({ ...fall, moverTokenUnits: need }));
  assert.equal(thin.action, "sell");
  assert.equal(thin.lowFloat, true);
  assert.equal(followStep(input({ ...fall, moverTokenUnits: 3n * need })).lowFloat, false);
});

test("market closed → no send; --force-one-step ignores the hours", () => {
  const closed = followStep(input({ marketOpen: false, real: { price: 103, source: "yahoo" } }));
  assert.equal(closed.action, "skip");
  assert.equal(closed.reason, "market closed");
  assert.equal(followStep(input({ marketOpen: false, force: true, real: { price: 103, source: "yahoo" } })).action, "buy");
});

test("--force-one-step under 0.25% still sends one 0.5% step toward the target (up when the gap is 0)", () => {
  const up = followStep(input({ marketOpen: false, force: true, real: { price: 100.1, source: "yahoo" } }));
  assert.equal(up.action, "buy");
  assert.equal(up.stepPct, 0.5);
  const zero = followStep(input({ marketOpen: false, force: true, real: { price: 100, source: "yahoo" } }));
  assert.equal(zero.action, "buy");
  assert.equal(zero.stepPct, 0.5);
  const down = followStep(input({ marketOpen: false, force: true, real: { price: 99.9, source: "yahoo" } }));
  assert.equal(down.action, "sell");
  assert.equal(down.stepPct, -0.5);
  // The floors still hold.
  assert.equal(followStep(input({ force: true, real: { price: 100, source: "yahoo" }, moverEthWei: 0n })).action, "skip");
});

test("real price: Yahoo when ≤ 5 min old, else Chainlink when healthy, else none → 'no real price'", () => {
  const fresh = { price: 101, at: new Date(NOW.getTime() - 4 * 60_000).toISOString() };
  const stale = { price: 101, at: new Date(NOW.getTime() - 6 * 60_000).toISOString() };
  assert.deepEqual(pickRealPrice(NOW, fresh, null), { price: 101, source: "yahoo" });
  assert.deepEqual(pickRealPrice(NOW, stale, { price: 100.5, paused: false, stale: false }), { price: 100.5, source: "chainlink" });
  assert.equal(pickRealPrice(NOW, stale, { price: 100.5, paused: true, stale: false }), null);
  assert.equal(pickRealPrice(NOW, null, { price: 100.5, paused: false, stale: true }), null);
  const none = followStep(input({ real: null }));
  assert.equal(none.action, "skip");
  assert.equal(none.reason, "no real price");
});

test("follower lock pause: not granted → no run, health touched, the paused line; granted → one run, then unlock", async () => {
  let runs = 0;
  let touched = 0;
  let unlocked = 0;
  const lines: string[] = [];
  const run = async () => {
    runs++;
    return "stepped";
  };
  const denied = await withMoverLock({ tryLock: async () => false, unlock: async () => void unlocked++ }, () => void touched++, (l) => lines.push(l), run);
  assert.deepEqual(denied, { paused: true });
  assert.equal(runs, 0);
  assert.equal(unlocked, 0);
  assert.equal(touched, 1);
  assert.ok(lines.some((l) => l.includes(PAUSED_REASON)));
  assert.equal(PAUSED_REASON, "paused: another mover run holds MOVER_LOCK");

  const granted = await withMoverLock({ tryLock: async () => true, unlock: async () => void unlocked++ }, () => void touched++, (l) => lines.push(l), run);
  assert.deepEqual(granted, { paused: false, value: "stepped" });
  assert.equal(runs, 1);
  assert.equal(unlocked, 1);
  assert.equal(touched, 2);

  await assert.rejects(
    withMoverLock({ tryLock: async () => true, unlock: async () => void unlocked++ }, () => {}, () => {}, async () => {
      throw new Error("rpc down");
    }),
    /rpc down/,
  );
  assert.equal(unlocked, 2);
});

/** The recorded TSLA 1-minute day (2026-12-11), regular hours, nulls dropped. */
function tsla1m() {
  const file = resolve(import.meta.dirname, "../packages/core/src/__fixtures__/watch/bars/TSLA-1m-1d.json");
  const r = JSON.parse(readFileSync(file, "utf8")).chart.result[0];
  const { start, end } = r.meta.tradingPeriods.flat()[0];
  const closes: (number | null)[] = r.indicators.quote[0].close;
  const bars = (r.timestamp as number[])
    .map((t, i) => ({ t, c: closes[i] }))
    .filter((b) => typeof b.c === "number" && b.c > 0 && b.t >= start && b.t < end)
    .map((b) => ({ at: new Date(b.t * 1000).toISOString(), close: b.c as number, session: "2026-12-11" }));
  return { bars, previousClose: r.meta.chartPreviousClose as number };
}

test("--replay on TSLA-1m-1d.json is dry and gives mean and max tracking error", () => {
  const { bars, previousClose } = tsla1m();
  assert.equal(bars.length, 390);
  const r = replay(bars, POOL, previousClose);
  assert.equal(r.ticks, 390);
  assert.ok(r.steps > 0 && r.steps <= 390);
  assert.ok(Number.isFinite(r.meanTrackingErrPct) && Number.isFinite(r.maxTrackingErrPct));
  assert.ok(r.meanTrackingErrPct >= 0 && r.maxTrackingErrPct >= r.meanTrackingErrPct);
});

test("flags: --replay is always dry and refuses --execute; --follow, --force-one-step and the manual CLI", () => {
  assert.deepEqual(parseFollowArgs(["--replay", "2026-12-11"]), { mode: "replay", date: "2026-12-11" });
  assert.ok("error" in (parseFollowArgs(["--replay", "2026-12-11", "--execute"]) as object));
  assert.deepEqual(parseFollowArgs(["--follow", "--dry-run"]), { mode: "follow", dryRun: true });
  assert.deepEqual(parseFollowArgs(["--force-one-step", "tTSLA"]), { mode: "force", symbol: "tTSLA", dryRun: false });
  assert.deepEqual(parseFollowArgs(["--force-one-step"]), { mode: "force", symbol: null, dryRun: false });
  assert.deepEqual(parseFollowArgs(["1", "tNVDA"]), { mode: "manual" });
});

test("a restart mid-session keeps the anchor and the session spend (follower_sessions), so the target does not drift", () => {
  const tokenId = "0xcac85009c63e8685256cb729fffbba85830047ef";
  // 10:00: the session starts at P0 with previous close 100.
  const start = resumeSession(null, { tokenId, session: "2026-12-14", poolPrice: P0, previousClose: 100 });
  assert.deepEqual(start, { tokenId, session: "2026-12-14", anchorPool: P0, anchorReal: 100, spentWei: 0n });
  assert.deepEqual(anchorOf(start), ANCHOR);
  // A buy step is spent; a sell or a skip is not.
  const buy = followStep(input({ real: { price: 103, source: "yahoo" } }));
  const spent = afterStep(start, buy);
  assert.equal(spent.spentWei, buy.ethIn);
  assert.equal(afterStep(spent, followStep(input({ real: { price: 97, source: "yahoo" } }))).spentWei, buy.ethIn);
  assert.equal(afterStep(spent, followStep(input({ real: { price: 100, source: "yahoo" } }))).spentWei, buy.ethIn);
  // Noon: real +3%, the pool already followed to P0 × 1.03. The follower restarts and reads its stored row.
  const restarted = resumeSession(spent, { tokenId, session: "2026-12-14", poolPrice: P0 * 1.03, previousClose: 100 });
  assert.deepEqual(restarted, spent);
  const atTarget: PoolView = { reserveEth: POOL.reserveEth, reserveToken: BigInt(Math.round(Number(POOL.reserveToken) / 1.03)) };
  const s = followStep(input({ pool: atTarget, anchor: anchorOf(restarted), real: { price: 103, source: "yahoo" }, spentThisSessionWei: restarted.spentWei }));
  close(s.target!, P0 * 1.03, 1e-15); // not P0 × 1.03 × 1.03
  assert.equal(s.action, "skip");
  // A stored row of another day, or another token, starts a fresh session.
  assert.deepEqual(resumeSession(spent, { tokenId, session: "2026-12-15", poolPrice: 0.00003, previousClose: 103 }), { tokenId, session: "2026-12-15", anchorPool: 0.00003, anchorReal: 103, spentWei: 0n });
  assert.equal(resumeSession(spent, { tokenId: "0x7112e0d6cca43cdb58450476d2d3691e00db9969", session: "2026-12-14", poolPrice: P0, previousClose: 100 }).spentWei, 0n);
});

test("a sell with too small an allowance is a skip (never an approve inside a step), so --force-one-step is one tx", () => {
  const fall = { real: { price: 97, source: "yahoo" as const } };
  const need = tokenInForPriceDrop(POOL.reserveToken, 2);
  const short = followStep(input({ ...fall, allowanceUnits: need - 1n }));
  assert.equal(short.action, "skip");
  assert.equal(short.reason, ALLOWANCE_SHORT_REASON);
  assert.equal(ALLOWANCE_SHORT_REASON, "allowance short: run market-mover.ts --approve first");
  assert.equal(followStep(input({ ...fall, allowanceUnits: need })).action, "sell");
  assert.equal(followStep(input({ ...fall, force: true, marketOpen: false, allowanceUnits: 0n })).action, "skip");
  // Buys need no allowance.
  assert.equal(followStep(input({ real: { price: 103, source: "yahoo" }, allowanceUnits: 0n })).action, "buy");
});

test("flags: --approve [symbol]; FOLLOW_DRY_RUN=1 (compose) means --dry-run", () => {
  assert.deepEqual(parseFollowArgs(["--approve"]), { mode: "approve", symbol: null, dryRun: false });
  assert.deepEqual(parseFollowArgs(["--approve", "tTSLA"]), { mode: "approve", symbol: "tTSLA", dryRun: false });
  assert.deepEqual(parseFollowArgs(["--follow"], { FOLLOW_DRY_RUN: "1" }), { mode: "follow", dryRun: true });
  assert.deepEqual(parseFollowArgs(["--follow"], { FOLLOW_DRY_RUN: "0" }), { mode: "follow", dryRun: false });
  assert.deepEqual(parseFollowArgs(["--follow"], {}), { mode: "follow", dryRun: false });
  assert.deepEqual(parseFollowArgs(["--force-one-step", "tNVDA"], { FOLLOW_DRY_RUN: "1" }), { mode: "force", symbol: "tNVDA", dryRun: true });
});
