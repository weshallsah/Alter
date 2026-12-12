# Exit plan — contract

Traces to [harness.md](harness.md) (stage map v2, approved) and [brief.md](brief.md). Every builder works from this file
and its acceptance tests alone. Where an earlier draft said something else, this file wins.

## 0. Decisions this contract makes
1. **One trigger per card.** `CardConditionsSchema` stays an unrefined object with `priceChangePct?`, `windowMin?` and
   the new `costChangePct?`. The exactly-one-trigger rule lives only in `CardSchema` and `CardInputSchema` (§2.1).
2. **Lines compare the sell quote**, never pool spot: `quoteTokenToEth(units) ÷ units` against `avgCostEth × (1 + costChangePct/100)`.
3. **Bounds, one set everywhere** (`exitBoundIssues`, so `exitEditIssues`, arm, edit): take profit from the floor (§2.2)
   to **200%**; stop loss **2% to 50%**; share a **whole number 1–100**. The schema is looser on purpose: `costChangePct`
   only checks −50..200 and not 0, so a stored `−1` or `+0.5` parses; the floor, the 2% minimum and the whole-number share
   are checked only in `exitBoundIssues`, which every route that writes a cost card runs.
4. **X and Y**: X = clamp(round1(m), floorX, 50), Y = clamp(round1(1.5·m), 2, 50), with m the measured typical move.
   Defaults: X = max(4, floorX), Y = 6.
5. **Share**: the median of this vault's sells of the token, **rounded to a whole percent**; 25 with no sells.
6. **One plan type.** Core's `ExitPlan` is JSON-safe (bigints as decimal strings) and is the api's and the web's view
   type. There is no separate `ExitPlanView`.
7. **One set of refusal codes and texts**, made in core (`exitNoneText`). The api, the worker's `status_note` and the
   web show them as given. The web never writes a note of its own.
8. **The edit route takes `costChangePct`** for cost cards. It never reuses `priceChangePct` as a magnitude.
9. **`ruleKeyOf`**: a window card's key stays byte for byte the same. A cost card appends `|cost:{pct}|{leg}`.
10. **Migration** `exit_plan`, numbered when built (`0022_exit_plan` if Watch's `0021_watch` has landed). It includes the
    unique index on armed exit legs and `vault_scans.withdrawn_scanned` (§3.1).
11. **Cost cards come only from an exit plan.** `POST /cards` (and Watch's `once` path through the same body) refuses
    `costChangePct` (§4.4). So "exit card" (`exit IS NOT NULL`) and "cost card" (`isCostCard`) are always the same cards.
12. **Re-arming, confirming and editing an exit card are checked like arming** (§4.4): one armed leg of each kind per token, the
    exit columns reset, and a line already past the quote needs `confirmSellNow`.
13. **`syncMoves` keeps tx hashes.** Its default is a new api reader, `readSyncMoves` (`apps/api/src/exit-moves.ts`), with its
    own cache. `packages/chain`'s `syncLogsCached` and `SyncLog` stay as they are (they hold no hash).
14. **Sample job 1 is corrected.** The real vault has 6 tAAPL sells, not 1. The share proof for the median uses the
    synthetic fixture `S-SHARE` (§8), because every real sell is about 25% of the holding.
15. **A card's own sale never clears its latch** (§3.4). Selling lowers the pool price by about twice the sale's impact,
    so the next quote is under a take profit's line after any sale. A take profit therefore clears on **spot** against a
    stored **clear line** `exit_clear_eth` = `min(lineEth, spot after this sale) × (1 − 0.5%)`, worked out when it latches.
    A stop loss clears on the quote against its line (its own sale moves the price away from that line).
16. **A crash after the send never sells twice** (§3.4). An intent left without a decision (an orphan) keeps the latch
    until the worker **confirms** nothing was sent: 15 minutes old, the agent has no pending transaction (nonces), the
    vault's events are scanned past that nonce read, and they hold no sale of the token after the latch. Otherwise only a
    price move across the clear line clears it.
17. **No plan before the withdrawal backfill** (§3.2, §4.1). A vault whose `withdrawn_scanned` is false gets no plan and
    no `missing_units`: every held token is `cost_pending` with its own text. The worker backfills every such vault, with
    or without exit cards.
18. **The worker's floor uses this tick's price** (§3.6). When the card's share is worth under 0.00005 ETH at spot (a
    gap past a floor-raised stop line), the worker raises the share to the smallest whole percent that reaches it. It
    pauses only when the whole holding is worth under 0.00005 ETH.

## 1. Files, order, and the owner's files

| Stage | Package | Files |
|---|---|---|
| 4 | `packages/core/src` | new `exits.ts`; `schemas.ts`, `match.ts`, `render.ts`, `replay.ts`, `suggest.ts`, `habits.ts` (uses `fifoTake`), `agent-events.ts`, `index.ts` (`export * from "./exits.js";`) |
| 5 | `packages/db` | `src/schema.ts`, `drizzle/00NN_exit_plan.sql`, `src/vault-store.ts` (kind `withdrawn`) |
| 5 | `packages/chain/src` | `abi.ts`, `event-store.ts` (additive only, §3.2) |
| 5 | `apps/worker/src` | `agent.ts` (incl. `ChainOps.readWithdrawn` §3.2 and `ChainOps.agentNonces` §3.4), new `exit-scan.ts`, `intent.ts` |
| 6 | `apps/api/src` | new `routes/exits.ts`, new `exit-moves.ts`; `app.ts`, `routes/cards.ts`, `routes/habits.ts`, `routes/chat.ts`, `routes/suggestions.ts` (pause filter) |
| 7 | `apps/web` | new `components/exits/exit-plan-card.tsx`, `components/exits/exit-edit-tray.tsx`, `app/(app)/chat/blocks/exit-plan-block.tsx`; `lib/types.ts`, `components/arm/model.ts`, `components/arm/arm-tray.tsx`, `components/dashboard/suggestions-tile.tsx`, `components/dashboard/your-cards.tsx`, `components/habits/edit-tray.tsx`, `components/habits/habit-card.tsx`, `components/habits/habits-place.tsx`, `components/habits/make-card-tile.tsx`, `components/habits/account-bar.tsx`, `app/(app)/chat/blocks/habits-block.tsx`, `app/(app)/chat/chat-lib.ts`, `app/(app)/chat/message.tsx`, agent-console `model.ts`, `price-panel.tsx`, `sentence.ts` |

Order: 4 → 5 → 6 → 7. Stage 5 waits for Watch's `agent.ts` and `intent.ts`; stage 6 for Watch's `cards.ts`, `chat.ts`,
`app.ts`; stage 7 for Watch's `suggestions-tile.tsx`, `chat-lib.ts`, `message.tsx`. Never in parallel with Watch.

**The owner's uncommitted files** (`git status` today): `packages/chain/src/*`, `apps/api/src/routes/{habits,chat}.ts`,
`apps/web/components/arm/arm-tray.tsx`, `apps/web/components/habits/*`, `apps/web/app/(app)/chat/blocks/habits-block.tsx`,
and the agent-console files. A stage edits one only after the owner commits it or says yes, and changes only the lines
this contract names. After each edit the worker runs `git diff` and shows that every owner hunk below is still there:

| File | Owner hunks that must stay |
|---|---|
| `apps/api/src/routes/habits.ts` | 158–168: the no-vault `readHistory` |
| `apps/api/src/routes/chat.ts` | 536: `deps.history(vaultRow.address, vaultRow.ownerEvm)` |
| `apps/web/components/arm/arm-tray.tsx` | all current hunks |
| `apps/web/components/habits/account-bar.tsx` | 42: "this wallet and its vault" (the new string keeps it) |
| `apps/web/app/(app)/chat/blocks/habits-block.tsx` | 50 |
| `apps/web/components/habits/habits-place.tsx` | 264 and 474 |

Watch adds `cards.once` (a column, and `once?` on the `POST /cards` body, not on `CardSchema`) and migration `0021_watch`.
Exit cards are always `once = false`. No name here collides with Watch.

## 2. Core (stage 4)

zod 4.6.7 facts, checked in `packages/core`: `.partial()`, `.omit()` and `.pick()` throw on a refined object; `.extend()`
and `.strict()` work on one and keep the refinement; a refine on a single field does not block `.partial()`.

### 2.1 Schema (`schemas.ts`)
```ts
export const CARD_MAX_TAKE_PROFIT_PCT = 200;
export const CARD_MAX_STOP_LOSS_PCT = 50;
export const CARD_MIN_STOP_LOSS_PCT = 2;
const nonZero = (n: number) => n !== 0;

/** Unrefined on purpose: apps/api/src/routes/habits.ts:47 calls .partial() on it. */
export const CardConditionsSchema = z.object({
  /** Window trigger: signed % move within windowMin. Negative means a drop. */
  priceChangePct: z.number().finite().refine(nonZero, "must not be 0").optional(),
  windowMin: z.number().int().positive().max(1440).optional(),
  /** Cost trigger: signed % of a sale's quote against the average buy price. + take profit, − stop loss. */
  costChangePct: z.number().finite()
    .min(-CARD_MAX_STOP_LOSS_PCT, `A stop loss can be at most ${CARD_MAX_STOP_LOSS_PCT}% below what you paid.`)
    .max(CARD_MAX_TAKE_PROFIT_PCT, `A take profit can be at most ${CARD_MAX_TAKE_PROFIT_PCT}% above what you paid.`)
    .refine(nonZero, "must not be 0").optional(),
  minMinutesSinceLastTrade: /* unchanged */,
  maxExposurePct: /* unchanged */,
});

export const ExitLegNameSchema = z.enum(["take_profit", "stop_loss"]);
export type ExitLegName = z.infer<typeof ExitLegNameSchema>;
export type CardTrigger =
  | { kind: "window"; priceChangePct: number; windowMin: number }
  | { kind: "cost"; costChangePct: number; leg: ExitLegName };

export const TRIGGER_NONE = "A card needs a trigger: a price move within a window, or a line against what you paid.";
export const TRIGGER_BOTH = "A card has one trigger: a price move within a window, or a line against what you paid, not both.";
export const TRIGGER_HALF = "A price-move card needs both the move and the window.";
export const TRIGGER_COST_BUY = "A line against what you paid can only sell.";

/** Null when the card has exactly one trigger, and a cost trigger only on a sell. */
export function cardTriggerIssue(c: CardConditions, action?: CardAction): string | null {
  const win = c.priceChangePct !== undefined || c.windowMin !== undefined;
  const cost = c.costChangePct !== undefined;
  if (win && cost) return TRIGGER_BOTH;
  if (cost) return action && action.side !== "sell" ? TRIGGER_COST_BUY : null;
  if (c.priceChangePct === undefined || c.windowMin === undefined) return win ? TRIGGER_HALF : TRIGGER_NONE;
  return null;
}
/** Throws Error(issue) for a bad card. Every reader of a trigger goes through this or isCostCard. */
export function cardTrigger(c: CardConditions): CardTrigger;   // cost: leg = costChangePct > 0 ? "take_profit" : "stop_loss"
export const isCostCard = (c: CardConditions): boolean => c.costChangePct !== undefined;

const CardBaseSchema = z.object({ id: z.uuid(), sourceText: z.string().min(1), conditions: CardConditionsSchema,
  action: CardActionSchema, status: CardStatusSchema });
const triggerRule = (card: { conditions: CardConditions; action: CardAction }, ctx) => {
  const issue = cardTriggerIssue(card.conditions, card.action);
  if (issue) ctx.addIssue({ code: "custom", path: ["conditions"], message: issue });
};
export const CardSchema = CardBaseSchema.superRefine(triggerRule);
/** Unrefined, for callers that need .omit/.pick/.partial. Never parse a card with it. */
export const CardInputBaseSchema = CardBaseSchema.omit({ id: true, status: true });
export const CardInputSchema = CardInputBaseSchema.superRefine(triggerRule);
```
- `cards.ts:43` `CardInputSchema.extend({ confirmed }).strict()` keeps working and keeps the rule.
- Old stored cards parse unchanged. `canonicalJson` drops undefined keys, so a window card's JSON is byte-identical.

`CardAgentStateSchema` gains four optional fields (existing callers compile unchanged):
```ts
/** Cost cards: ETH per whole token, average of the known lots. Null = unknown. */
avgCostEth: z.number().positive().finite().nullable().optional(),
/** Cost cards: the card sold at its line and the price hasn't crossed back. */
latched: z.boolean().optional(),
/** Cost cards: quoteTokenToEth(sale units) ÷ units, whole tokens, this tick. */
quoteEthPerToken: z.number().positive().finite().nullable().optional(),
/** Cost cards, latched: the stored clear line (cards.exit_clear_eth, §3.4). Only words use it. */
clearEth: z.number().positive().finite().nullable().optional(),
```

### 2.2 Constants and small helpers (`exits.ts`)
```ts
export const EXIT_POOL_FEE_PCT = 0.3;
export const EXIT_FEE_KEEP = 0.997;
export const EXIT_TP_EXTRA_PCT = 0.5;
export const EXIT_TP_MIN_PCT = 1;
export const EXIT_MAX_LINE_PCT = 50;      // a measured X or Y never goes above this
export const EXIT_SL_PER_MOVE = 1.5;
export const EXIT_DEFAULT_TP_PCT = 4;
export const EXIT_DEFAULT_SL_PCT = 6;
export const EXIT_MIN_WINDOWS = 6;
export const EXIT_WINDOW_MIN = 240;
export const EXIT_DEFAULT_SELL_PCT = 25;
export const EXIT_EPS = 1e-9;             // relative tolerance on line comparisons
export const EXIT_CLEAR_MARGIN_PCT = 0.5;  // §3.4: a latched take profit clears this far under min(line, spot after its sale)

/** max(1, round2(0.3 + bps/100 + 0.5)); null bps counts as 0. */
export function takeProfitFloorPct(maxSlippageBps: number | null): number;
/** ETH, 3 significant figures, never exponent form, trailing zeros trimmed: 7.552116 → "7.55", 0.00001071 → "0.0000107", 0.26 → "0.26" (not "0.260"), 0.000042 → "0.000042" (not "0.0000420"), 2 → "2". */
export function formatEthPrice(n: number): string;
/** Raw units → whole tokens, trailing zeros trimmed, no thousands separators: (1152231n, 8) → "0.01152231". */
export function formatTokenUnits(raw: bigint, decimals: number): string;
/** 0.997·u·Re/(Rt + 0.997·u), whole units. */
export function quoteSellEth(units: number, pool: { ethReserve: number; tokenReserve: number }): number;
/** Rt·(0.997/(1−L) − 1)/0.997 with L = bps/10000; 0 when L ≤ 0.003. Same measure as the worker's expectedSlippageBps. */
export function maxSellUnits(pool: { ethReserve: number; tokenReserve: number }, maxSlippageBps: number): number;
/** The FIFO loop now at habits.ts:119-129, shared. Mutates lots. */
export function fifoTake(lots: { qty: number; price: number }[], qty: number): { qty: number; cost: number };
```
`takeProfitPct` in `habits.ts` calls `fifoTake` instead of its own loop; existing habits tests stay green with identical
numbers. `exits.ts` imports from `schemas.ts` and `evaluate.ts` (`formatAmount`) and never from `match.ts`.
Percents in text use `formatAmount` with at most 1 decimal ("4%", "7.5%").

### 2.3 The cost check (`match.ts`)
`ConditionResult.name` becomes `"price_change" | "cost_change" | "cooldown" | "exposure"`. In `checkCard`, the first result
is `isCostCard(c) ? costCheck(c, agent) : priceCheck(...)`; the window branch reads `cardTrigger(c)`. Then cooldown and
exposure, unchanged. `matchCard` is unchanged.
```ts
export const COST_UNKNOWN = "Alter doesn't know what you paid for this stock, so this card can't sell.";
export const COST_NO_QUOTE = "No sell price for this stock right now, so the card waits.";

function costCheck(c: CardConditions, agent: CardAgentState): ConditionResult {
  const pct = c.costChangePct!; const tp = pct > 0; const name = "cost_change" as const;
  const avg = agent.avgCostEth ?? null;
  if (avg === null || !(avg > 0) || !Number.isFinite(avg)) return { name, pass: false, detail: COST_UNKNOWN };
  const line = avg * (1 + pct / 100);
  const clear = agent.clearEth ?? line;   // the stored clear line when the worker gives it
  if (agent.latched === true) return { name, pass: false,
    detail: `This card already sold at its line. It sells again only after the price goes back ${tp ? "under" : "over"} ${formatEthPrice(clear)} ETH and crosses it again.` };
  const q = agent.quoteEthPerToken ?? null;
  if (q === null || !(q > 0) || !Number.isFinite(q)) return { name, pass: false, detail: COST_NO_QUOTE };
  const pass = tp ? q >= line * (1 - EXIT_EPS) : q <= line * (1 + EXIT_EPS);
  const vs = (q / avg - 1) * 100;
  return { name, pass, detail: `A sale now brings ${formatEthPrice(q)} ETH a token, ${formatAmount(round1(Math.abs(vs)))}% ${vs >= 0 ? "above" : "below"} your average buy price of ${formatEthPrice(avg)} ETH; the card sells at ${formatEthPrice(line)} ETH a token or ${tp ? "more" : "less"} (${formatAmount(Math.abs(pct))}% ${tp ? "above" : "below"}).` };
}
```

### 2.4 `agent-events.ts`
- `CardEvalOutcomeSchema` adds: `latched`, `stop_loss_hold`, `holding_mismatch`, `cost_unknown`, `exit_paused`,
  `cost_pending` (withdrawal backfill not done yet). `no_price` already exists and is reused.
- `card_eval` detail adds:
```ts
note: z.string().optional(),
cost: z.object({ priceEth: z.number().nullable(), avgCostEth: z.number().nullable(), linePct: z.number(),
  lineEth: z.number().nullable(), latched: z.boolean(), pass: z.boolean(),
  clearEth: z.number().nullable().optional(), spotEth: z.number().nullable().optional() }).optional(),
```
  `priceEth` = this tick's quote per token, `linePct` = `costChangePct`, `latched` = the value after this tick,
  `clearEth` = the stored clear line while latched (else null), `spotEth` = this tick's `pool.priceEth`.
  On cost cards `trigger` is left out.

### 2.5 `render.ts`
`renderCard` branches on `cardTrigger(c)`. The window branch is byte-identical to today. The cost branch:
`When {token} sells for {|pct|}% or more {above|below} your average buy price, {what}, once each time the price crosses that line`
with `what` and the limits as today. Example: "When tAAPL sells for 4% or more above your average buy price, sell 25% of
the tAAPL held, at most once every 5 minutes, once each time the price crosses that line."

### 2.6 Replay and suggest
- `replayCard` throws `Error("A line against what you paid has no replay.")` for a cost card; otherwise it reads
  `cardTrigger(conditions).windowMin`.
- `scoreRule` and `candidateRules` make window cards only and read through `cardTrigger`. `compareSuggestions` uses `?? 0`.
- `ruleKeyOf(rule: { conditions; action; exit?: { leg: ExitLegName } | null })`: the array and join stay as today, so a
  window card's key is byte-identical (dismissed `ruleKey`s depend on it). When `costChangePct` is set it appends
  `|cost:${costChangePct}|${exit?.leg ?? cardTrigger(c).leg}`.

### 2.7 Vault events and `openLots`
```ts
interface EvBase { blockNumber: bigint; logIndex: number; txHash: string }
export type ExitVaultEvent =
  | (EvBase & { kind: "swapped"; tokenOut: string; amountIn: bigint /* wei */; amountOut: bigint /* raw */ })
  | (EvBase & { kind: "sold"; tokenIn: string; amountIn: bigint /* raw */; ethOut: bigint /* wei */ })
  | (EvBase & { kind: "withdrawn"; token: string; amount: bigint /* raw */ })
  | (EvBase & { kind: "allowed"; token: string; allowed: boolean });             // ignored
/** Stored vault_events rows (args as decimal strings, checksummed or lower-case addresses) → ExitVaultEvent[]. */
export function exitEventsFromRows(rows: { blockNumber: bigint | string | number; logIndex: number; txHash: string; kind: string; args: Record<string, unknown> }[]): ExitVaultEvent[];

export interface Lot { units: bigint; costWei: bigint; txHash: string }
export type HoldingStatus = "ok" | "none" | "missing_units" | "unknown_cost";
export interface OpenLots {
  lots: Lot[];                       // known-cost lots, oldest first
  fifoUnits: bigint;                 // Σ lots.units
  remainingCostWei: bigint;          // Σ lots.costWei
  heldUnits: bigint;                 // balance when given, else fifoUnits
  knownUnits: bigint;                // min(fifoUnits, heldUnits)
  unknownCostUnits: bigint;          // heldUnits − fifoUnits when balance > fifo, else 0n
  missingUnits: bigint;              // fifoUnits − balance when balance < fifo, else 0n
  avgCostWeiPerWhole: bigint | null; // floor(remainingCostWei × 10^decimals ÷ fifoUnits); null when fifoUnits = 0n
  avgCostEth: number | null;         // Number(avgCostWeiPerWhole) / 1e18
  lastBuy: { block: string; logIndex: number } | null;   // newest swapped of this token
  status: HoldingStatus;
}
export function openLots(events: ExitVaultEvent[], token: string, opts: { decimals: number; balance?: bigint }): OpenLots;
```
Rules:
- Only events for `token` count; addresses compare case-insensitively.
- Events sort by `(blockNumber, logIndex)`; input order doesn't matter. An exact duplicate `(blockNumber, logIndex)` counts once.
- `swapped` pushes `{ units: amountOut, costWei: amountIn, txHash }`.
- `sold` and `withdrawn` take units first in, first out. A part-used lot loses `floor(costWei × take ÷ units)`, which is
  subtracted, so the rest never drifts. Withdrawals have no proceeds.
- Units sold or withdrawn beyond the known lots do nothing (they were unknown-cost units).
- Status, first match wins: `heldUnits == 0n` → `none`; `balance < fifoUnits` → `missing_units`;
  `knownUnits * 2n < heldUnits` → `unknown_cost`; else `ok`.
- bigint throughout, so the hand-worked fixtures match exactly.

### 2.8 `usualSellPct`
```ts
export interface UsualSell { pct: number; sells: number }
export function usualSellPct(events: ExitVaultEvent[], token: string): UsualSell | null;
```
Chain order, running holding (`swapped` adds; `sold` and `withdrawn` subtract, never below 0). For each `sold` with
`held > 0n` and `amountIn <= held`: share = `Number(amountIn * 1_000_000n / held) / 10_000`. A sell larger than the holding
is left out. `pct = min(100, max(CARD_MIN_SELL_PCT, Math.round(median(shares))))`; an even count takes the mean of the two
middle values. Null with 0 counted sells. Never uses the habits history.

### 2.9 `typicalMovePct` and `exitLines`
```ts
export interface MovePoint { at: string; price: number; txHash: string | null }
export interface TypicalMove { medianPct: number; windows: number; from: string; to: string }
export function typicalMovePct(points: MovePoint[], ownTxHashes: ReadonlySet<string>, opts?: { windowMin?: number }): TypicalMove | null;
export function exitLines(move: TypicalMove | null, maxSlippageBps: number | null):
  { takeProfitPct: number; stopLossPct: number; floorPct: number; basis: "measured" | "default" };
```
1. Stable sort by `at` (input order breaks ties).
2. Step `i ≥ 1` has ratio `p[i]/p[i−1]` and belongs to the window of `p[i].at`. It is an **others** step when `txHash !== null`
   and `txHash.toLowerCase()` is not in `ownTxHashes` (the set holds lower-case hashes of this vault's swapped and sold events).
3. Windows are UTC buckets `floor(t / (240·60000))`, non-overlapping.
4. A window qualifies when it holds ≥ 1 others step with ratio ≠ 1. Its move = `|Π(others' ratios) − 1| × 100`; own steps
   and steps with no hash are left out of the product.
5. `medianPct = round2(median(moves))`; `from`/`to` = first and last point's `at`.
6. Null when qualifying windows < 6, or `medianPct === 0`.

`MovePoint.txHash` is the hash of the transaction that emitted the Sync log. Live points come from `readSyncMoves` (§4.1),
which keeps it; a reader that drops hashes makes every plan `default`.

`exitLines`: `floorPct = takeProfitFloorPct(bps)`. Measured: X = clamp(round1(m), floorPct, 50), Y = clamp(round1(1.5·m), 2, 50).
Default (move null): X = max(4, floorPct), Y = 6.

### 2.10 `exitPlan` (E4)
```ts
export interface ExitPlanInput {
  tokenId: string; tokenSymbol: string; decimals: number;
  events: ExitVaultEvent[];                 // this vault's only
  balance: bigint;                          // balanceOf(vault)
  move: TypicalMove | null;
  pool: { ethReserve: number; tokenReserve: number };   // whole units, now
  charter: { bannedTokens: string[]; maxTradeAmount: number; maxSlippageBps: number } | null;
  legs?: ExitLegName[];                     // legs still missing; default both
  edits?: { takeProfitPct?: number; stopLossPct?: number; sellPct?: number };   // checked by exitEditIssues first
}
export interface ExitLeg {
  leg: ExitLegName;
  linePct: number;              // = costChangePct: +X or −Y
  lineEth: number;              // avgCostEth × (1 + linePct/100)
  sellPct: number;              // whole percent, after the rules below
  minSellPct: number;           // smallest whole share whose sale at lineEth reaches CARD_MIN_SIZE_ETH (101 when none)
  shareFrom: "usual" | "default" | "edit";
  adjusted: "floor" | "all" | "slippage" | null;
  sellUnits: string;            // raw: heldUnits × sellPct / 100, floor
  saleEth: number;              // sellUnits (whole) × lineEth
  quoteEthPerToken: number;     // quoteSellEth(sellUnits whole) ÷ sellUnits whole
  asks: boolean;                // saleEth > charter.maxTradeAmount
  pastLine: boolean;
  card: { sourceText: string; conditions: CardConditions; action: { side: "sell"; tokenOut: string; sellPct: number }; exit: { leg: ExitLegName } };
  sentence: string;
  notes: string[];
}
export interface ExitPlan {
  tokenId: string; tokenSymbol: string; decimals: number;
  heldUnits: string; knownUnits: string; unknownCostUnits: string;      // raw, decimal strings
  avgCostEth: number;           // known lots only
  priceEth: number;             // spot, ethReserve ÷ tokenReserve
  vsCostPct: number;            // round1((priceEth / avgCostEth − 1) × 100)
  basis: "measured" | "default"; move: TypicalMove | null; floorPct: number;
  usualSell: UsualSell | null;
  legs: ExitLeg[];              // stop_loss first, then take_profit
  dropped: { leg: ExitLegName; reason: string }[];
  pastLine: ExitLegName | null; // the first leg with pastLine
  notes: string[];              // unknown-cost, basis, share source, in that order
  sentence: string;             // legs' sentences, then their notes, then plan notes, joined with " "
  lastBuy: { block: string; logIndex: number };
}
export type ExitNoneReason = "banned" | "no_holding" | "missing_units" | "unknown_cost" | "no_legs" | "no_price" | "cost_pending";
export type ExitPlanResult = { plan: ExitPlan } | { plan: null; code: ExitNoneReason; reason: string };
export function exitPlan(input: ExitPlanInput): ExitPlanResult;
export function exitBoundIssues(edits: { takeProfitPct?: number; stopLossPct?: number; sellPct?: number } | undefined, floorPct: number): string[];
export function exitEditIssues(edits: ExitPlanInput["edits"], plan: ExitPlan, arming: ExitLegName[]): string[];
export function exitNoneText(code: ExitNoneReason, ctx: { symbol: string; decimals: number; lots?: OpenLots; dropped?: string[] }): string;
```
Steps, in order:
1. **Banned**: `charter.bannedTokens` holds the token (any case) → `banned`.
2. **Holdings**: `openLots(events, tokenId, { decimals, balance })`. `none` → `no_holding`; `missing_units` and
   `unknown_cost` → those codes. `ethReserve` or `tokenReserve` ≤ 0 or not finite → `no_price`.
3. **Lines**: `exitLines(move, charter?.maxSlippageBps ?? null)`; `edits.takeProfitPct` / `edits.stopLossPct` replace X / Y.
4. **Each requested leg** (`H` = heldUnits whole, `F` = `CARD_MIN_SIZE_ETH`):
   1. Share: `edits.sellPct`, else `usualSellPct(...).pct`, else 25.
   2. Slippage cap (Charter given): when `H × s/100 > maxSellUnits` → `s = floor(maxSellUnits/H × 100)`, `adjusted: "slippage"`.
      `s < 1` → drop the leg (too thin).
   3. Floor: when `H × s/100 × lineEth < F` → `s = ceil(F/(H × lineEth) × 100 − 1e-9)`, `adjusted: "floor"`. If that is > 100:
      use 100 when `H × lineEth ≥ F`, else drop the leg (too small). If the raised share is above the slippage cap, drop (too thin).
   4. Dust: when `(H − H×s/100) × lineEth < F` → `s = 100`, `adjusted: "all"`, **but only when the whole holding fits the
      slippage cap** (`H ≤ maxSellUnits`, or Charter `null`). When it does not, `s` and `adjusted` stay as steps 1–3 left them
      and the leg gets the **dust-kept** note (below): the share that fits is sold and the rest stays in the vault. The leg is
      never dropped for this. (Otherwise the worker would try to sell the whole balance, evaluate would refuse on slippage, and
      the card would back off at every crossing.)
   5. `asks = saleEth > charter.maxTradeAmount`.
   6. `pastLine`: `quoteEthPerToken` against `lineEth`, same test and `EXIT_EPS` as `costCheck`.
5. Every requested leg dropped → `no_legs`, reason = the dropped reasons joined with " ".

Charter `null` skips the banned, slippage-cap and per-trade steps. Sells always size from the real balance (`heldUnits`).
The leg's card: `conditions = { costChangePct: linePct, minMinutesSinceLastTrade: CARD_MIN_WAIT_MIN, maxExposurePct: 0 }`,
no `priceChangePct`, no `windowMin`; `sourceText = "Suggested by Alter: " + renderCard(...)`.

**Texts** (`{sym}` symbol; ETH with `formatEthPrice`, token amounts with `formatTokenUnits`, percents with `formatAmount`):

| Where | Text |
|---|---|
| leg, take profit | `Sell {s}% of your {sym} when it is {X}% above your average buy price ({line} ETH a token after fees).` |
| leg, stop loss | `Sell {s}% of your {sym} when it is {Y}% below your average buy price ({line} ETH a token after fees).` |
| plan, measured | `X and Y come from {sym}'s typical 4-hour move by other traders: {m}% over {n} windows of prices. Past prices, not a forecast.` |
| plan, default | `There are too few {sym} prices to measure its typical move, so these are Alter's defaults: {X}% and 6%.` |
| plan, usual share | `You usually sell {p}% of your {sym} (median of {n} sells).` |
| plan, default share | `You haven't sold {sym} from this vault, so each sale is 25%.` |
| plan, unknown cost | `{u} of your {h} {sym} came in from outside trades; the average buy price counts only the other {k}.` |
| leg, floor raise | `{a}% of your {sym} is worth under 0.00005 ETH, the smallest trade, so this sale is {b}%.` |
| leg, dust | `What would be left after this sale is worth under 0.00005 ETH, so it sells 100%.` |
| leg, dust kept | `What would be left after this sale is worth under 0.00005 ETH, but selling all of it would cost more than your Charter's {L}% slippage limit, so this sale is {s}% and the rest stays in your vault.` |
| leg, slippage cap | `Selling {a}% at once would cost more than your Charter's {L}% slippage limit, so this sale is {b}%.` |
| leg, per-trade | `This sale is about {e} ETH, over your per-trade limit of {lim} ETH, so Alter will ask you before it sells.` |
| leg, past stop line | `{sym} is already {p}% below what you paid: arming the stop loss sells {s}% at once.` |
| leg, past take profit | `{sym} is already {p}% above what you paid: arming the take profit sells {s}% at once.` |
| dropped, too small | `Your whole {sym} holding is worth under 0.00005 ETH at the {leg} line, so there is no {leg}.` ({leg} = "take profit" / "stop loss") |
| dropped, too thin | `{sym}'s market is too thin to sell the smallest trade within your slippage limit, so there is no {leg}.` |
| `banned` | `Your Charter bans {sym}, so Alter offers no exit plan for it.` |
| `no_holding` | `You hold no {sym}.` |
| `missing_units` | `Not selling {sym}: the vault holds {balance} but its trades add up to {held}. Some {sym} left the vault in a way Alter can't see, so it can't tell what you paid.` |
| `unknown_cost` | `Not selling {sym}: only {known} of your {balance} {sym} came from Alter's trades, so what you paid is unknown.` |
| `no_price` | `Alter can't read a price for {sym} right now.` |
| `no_legs` | the dropped reasons, joined with " " |
| `cost_pending` | `Alter is still reading this vault's past withdrawals, so it can't tell yet what you paid for {sym}. Try again in a minute.` (never from `exitPlan`; the api gives it, §4.1) |

`{p}` in the past-line notes is `round1(|quoteEthPerToken/avgCostEth − 1| × 100)`.

**`exitBoundIssues(edits, floorPct)`** (pure, needs no plan) returns the first four messages below, every one that applies, in
this order; empty = fine. **`exitEditIssues(edits, plan, arming)`** = `exitBoundIssues(edits, plan.floorPct)`, then the last two.
- `takeProfitPct < floorPct` → `Take profit must be at least {floor}% above what you paid: below that, the fees and slippage eat the gain.`
- `takeProfitPct > 200` → `Take profit can be at most 200% above what you paid.`
- `stopLossPct` outside 2–50 → `Stop loss must be between 2% and 50% below what you paid.`
- `sellPct` not a whole number 1–100 → `The share to sell must be a whole number from 1% to 100%.`
- an edit for a leg not in `arming` → `{takeProfitPct|stopLossPct} changes the {take profit|stop loss}, which you are not arming.`
- `sellPct` below an armed leg's `minSellPct` → `Selling {pct}% of your {sym} is about {eth} ETH, under the 0.00005 ETH smallest sale. Pick at least {minPct}%.`
  **One message per armed leg** whose `minSellPct` is broken, stop loss first, each with that leg's `{eth}` (`heldUnits` whole ×
  `pct`/100 × that leg's `lineEth`) and its own `{minPct}`. S-SMALL, both legs, `sellPct: 10` → two messages: `… about 0.0000122 ETH … Pick at least 41%.`
  then `… about 0.0000135 ETH … Pick at least 37%.` A route that shows one message shows the first.

## 3. Worker and database (stage 5)

### 3.1 Migration `00NN_exit_plan.sql`
Made with `pnpm --filter @alter/db exec drizzle-kit generate --name exit_plan` after Watch's `0021_watch` has landed
(so `0022_exit_plan`). Never edit `0021_watch`.
```sql
ALTER TABLE "cards" ADD COLUMN "exit" jsonb;
ALTER TABLE "cards" ADD COLUMN "exit_latched" boolean DEFAULT false NOT NULL;
ALTER TABLE "cards" ADD COLUMN "exit_line_eth" double precision;
ALTER TABLE "cards" ADD COLUMN "exit_clear_eth" double precision;
ALTER TABLE "cards" ADD COLUMN "exit_latch_block" bigint;
ALTER TABLE "cards" ADD COLUMN "status_note" text;
CREATE TABLE "exit_dismissals" (
  "owner_account_id" text NOT NULL,
  "token_id" text NOT NULL,                -- lower case
  "last_buy_block" bigint NOT NULL,
  "last_buy_log_index" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "exit_dismissals_pkey" PRIMARY KEY ("owner_account_id","token_id"));
CREATE UNIQUE INDEX "cards_owner_exit_leg" ON "cards" ("owner_account_id",("action"->>'tokenOut'),("exit"->>'leg'))
  WHERE "status" = 'armed' AND "exit" IS NOT NULL;
ALTER TABLE "vault_scans" ADD COLUMN "withdrawn_scanned" boolean DEFAULT false NOT NULL;
```
Drizzle (`cards`): `exit: jsonb("exit").$type<{ leg: ExitLegName }>()`, `exitLatched: boolean("exit_latched").notNull().default(false)`,
`exitLineEth: doublePrecision("exit_line_eth")`, `exitClearEth: doublePrecision("exit_clear_eth")`,
`exitLatchBlock: bigint("exit_latch_block", { mode: "bigint" })`, `statusNote: text("status_note")`; plus `exitDismissals` and
`vaultScans.withdrawnScanned`. Old cards get `exit = null`, `exit_latched = false`. **The exit columns** are `exit_latched`,
`exit_line_eth`, `exit_clear_eth`, `exit_latch_block` and `status_note`. The api resets them (`false`, `null`, `null`, `null`,
`null`) whenever it arms, re-arms or edits an exit card (`armCard` and the edit route, §4.4).

### 3.2 Scanning `TokenWithdrawn`
`event TokenWithdrawn(address indexed token, address indexed to, uint256 amount)` (`AlterVault.sol:60,129`), emitted only by
owner-only `withdrawToken`. Additive edits, after the owner's `packages/chain` work is committed or approved:
- `abi.ts`: add it to `walletAbi`; `export const tokenWithdrawnEvent = parseAbiItem("event TokenWithdrawn(address indexed token, address indexed to, uint256 amount)")`.
- `event-store.ts`: `VaultEvent.kind` adds `"withdrawn"`; add the event to `getLogs`; branch
  `TokenWithdrawn` → `{ ...base, kind: "withdrawn", args: { token: lower-case, to, amount: String(amount) } }`.
- `packages/db`: `"withdrawn"` in the `vaultEvents.kind` enum and `StoredVaultEvent.kind` (column is `text`, no SQL change).
- `tradeLogsOf`, `allowedLogsOf` ignore unknown kinds already; `history.ts` is not touched.
- **Backfill** (`apps/worker/src/exit-scan.ts`, exact names):
  ```ts
  export interface WithdrawnLog { blockNumber: bigint; logIndex: number; transactionHash: string; args: { token: string; to: string; amount: bigint } }
  /** TokenWithdrawn logs of one vault over [fromBlock, toBlock], inclusive. */
  export type WithdrawnLogReader = (vault: Address, fromBlock: bigint, toBlock: bigint) => Promise<WithdrawnLog[]>;
  export async function backfillWithdrawals(
    deps: { db: Db; readWithdrawn: WithdrawnLogReader },
    vault: { address: Address; deployBlock: bigint | null },
  ): Promise<void>;
  ```
  It reads `vault_scans.last_block` (no row → returns, nothing done), calls `readWithdrawn(address, deployBlock ?? 0n, last_block)`
  once, saves each log as kind `withdrawn` (`args: { token: lower-case, to, amount: String(amount) }`) with no `fromBlock`
  (nothing deleted; an existing `(vault, blockNumber, logIndex)` is kept), then sets `withdrawn_scanned = true`.
- **`ChainOps.readWithdrawn?: WithdrawnLogReader`** (optional, so existing fakes compile). `baseOps.readWithdrawn` =
  `getLogsChunked((a, b) => publicClient().getLogs({ address: vault, event: tokenWithdrawnEvent, fromBlock: a, toBlock: b }), from, to)`,
  mapped to `WithdrawnLog`.
- **In `tick`**, once per tick, after `reconcileTrades` and before the owner loop, when `ops(deps).readWithdrawn` is set:
  the **backfill pass** takes up to `EXIT_BACKFILL_PER_TICK` = 5 vaults that have a `vault_scans` row with
  `withdrawn_scanned = false`, **whether or not the owner has any card** (owners with an exit card first, then by `vaults.created_at`),
  and runs `backfillWithdrawals({ db, readWithdrawn }, { address, deployBlock })` for each, one after the other. A throw is
  logged and that vault is retried next tick. So every vault the event store has scanned gets backfilled, and `GET /exits`
  (which plans nothing for an unscanned vault, §4.1) is never stuck. When `readWithdrawn` is not set: no backfill and no RPC.
- Exit cards on a vault whose `withdrawn_scanned` is still false this tick skip with outcome `cost_pending` (no note).

### 3.3 Cost read per tick
- Only owners with ≥ 1 exit card (`exit IS NOT NULL`, status `armed` or `paused`) do this work.
- After `readVault` (which already synced the store): `eventStoreOf(deps).load(vault)` (DB only) → `exitEventsFromRows` →
  `openLots(events, tokenId, { decimals, balance })`.
- Decimals from `pools.get(tokenId).token.decimals` (per-tick `Map`); balance from the `readWallet` already in hand. No new RPC.
- Quote: one `quoteTokenToEth(units, token)` per exit card per tick, cached per `(tokenId, units)` within the tick.
  `q = weiToEth(quote) / (units / 10^decimals)`. `q ≤ 0` or not finite → skip `no_price`.
- `lineEth = avgCostEth × (1 + costChangePct/100)`; take profit passes at `q ≥ lineEth`, stop loss at `q ≤ lineEth`
  (`costCheck`, §2.3). A cost card reads no `price_points` window: market = `{ now, prices: [] }` plus
  `avgCostEth`, `quoteEthPerToken`, `latched` in the agent state. The revoked once-per-dip rule uses `latched`.

### 3.4 Latch lifecycle
- **Set (pre-latch)**: for an exit card whose verdict is `allow` or `ask`, one transaction inserts the intent and runs
  `UPDATE cards SET exit_latched = true, exit_line_eth = $lineEth, exit_clear_eth = $clearEth, exit_latch_block = $scanBlock WHERE id = $id`,
  **before** `act()` sends. `refuse` never latches.
  - `$scanBlock` = this vault's `vault_scans.last_block` as it stands after this tick's `readVault` (a sale sent now lands in a
    later block).
  - `$clearEth` (the **clear line**), worked out from this tick's pool and the intent's final `units`, all in whole units
    (`Re = reserveEth / 1e18`, `Rt = reserveToken / 10^decimals`, `u = units / 10^decimals`, `out = weiToEth(quoted)`):
    - take profit: `spotAfter = (Re − out) / (Rt + u)`, the spot this sale leaves if nobody else trades;
      `clearEth = min(lineEth, spotAfter) × (1 − EXIT_CLEAR_MARGIN_PCT / 100)` with `EXIT_CLEAR_MARGIN_PCT = 0.5` (core, §2.2).
      `spotAfter` ≤ 0 or not finite → `clearEth = lineEth × (1 − 0.005)`.
    - stop loss: `clearEth = lineEth`.
  - Why: a sale lowers spot by about `2u/Rt` and the next quote by more, so after any take-profit sale the next quote is under
    `lineEth` with no other trader moving. Spot after the sale is not under `spotAfter`, so the card's own sale can't clear it.
    A stop loss's own sale lowers the price, away from its clear line.
- **Keep** on tx `success`, `UNKNOWN`, a pending ask, an approved ask that succeeds, and an **orphan** (below).
- **Clear** (`exit_latched = false`, `exit_line_eth`, `exit_clear_eth`, `exit_latch_block` = null), only while this intent is
  still the card's newest intent:
  1. `act()` returns `!ok` with status ≠ `UNKNOWN`, or throws anything but `LockLost`;
  2. `reconcileTrades`: a `settled` row with status ≠ `success` (revert, `NOT_FOUND`). **Not** `orphan_recovered`: an orphan's
     transaction may have been sent (the crash case), so the orphan record itself never clears;
  3. `logOwnerAnswers`: declined, expired (`ASK_EXPIRED_NOTE`), or approved with `txStatus` ≠ `success`;
  4. **an orphan confirmed not sent** (clear-first pass, below).
- **Orphans.** An orphan intent is one whose only decision is the `reconcileTrades` orphan row (`event = 'evaluated'`,
  `txId` null, `txStatus = 'NOT_FOUND'`), or that has no decision yet. Its latch clears only when the worker confirms that no
  sale was sent, **all** of:
  1. the intent is at least `NOT_FOUND_AFTER_MS` (15 min) old, the same wait a hashed transaction gets before `NOT_FOUND`;
  2. this tick's **nonce read** says the agent has nothing in flight: `ChainOps.agentNonces?: (agent: Address) =>
     Promise<{ latest: number; pending: number; block: bigint }>`, called with `deps.config.agentId` (the agent's address), gave
     `pending === latest`. `baseOps.agentNonces` reads
     `block = getBlockNumber()`, then `getTransactionCount({ address: agent, blockNumber: block })` and
     `getTransactionCount({ address: agent, blockTag: "pending" })`. It is called **once per tick, after `reconcileTrades` and
     before the owner loop**, and only when some latched exit card's newest intent is an orphan at least 15 min old;
  3. this vault's `vault_scans.last_block` (after this tick's `readVault`) is ≥ that `block`, so every block where the sale
     could have landed has been scanned;
  4. `vault_events` of this vault holds **no `sold`** of the card's token with `block_number > exit_latch_block` (any caller:
     an owner sale there also keeps it, which only errs toward keeping).
  When `agentNonces` is not set, a read fails, or any condition fails, the latch is kept; only a price move across the clear
  line (below) clears it then. A kept orphan latch never sells: it is the same as a successful sale.
- **Clear-first pass**, per owner right after `readVault`, before the `byTrigger` loop and so before `waiting_approval`,
  `trade_gap`, `gas_capped`, `backing_off`, `token_busy`: every exit card with `exit_latched = true`, status `armed` or `paused`,
  whose pool is in hand. First the orphan rule above. Then the price rule against the **stored** clear line
  (`exit_clear_eth`; when it is null, `exit_line_eth`):
  - **take profit** clears when **spot** `pool.priceEth < exit_clear_eth`;
  - **stop loss** clears when the quote `q > exit_clear_eth`, with units = this tick's planned sale units (§3.6, steps 3–5).
    **When there are no planned units** (balance 0, or §3.6 steps 1–2 would pause: the holding is sold out or dust), it
    clears on **spot** instead: `pool.priceEth > exit_clear_eth`. Never quote a whole token (`10^decimals`) as a probe: these
    pools hold far less than one whole token (tAAPL is about 7.55 ETH a token, tNVDA about 21.9, and each pool was seeded
    with 0.01 ETH, `docs/base/budget.md`), so a one-token quote is a small fraction of spot, could never exceed the line,
    and the churn guard would then hold every buy card on that token for good.
  On clear: `deps.log`, and `card_eval.cost.latched = false`. Owners skipped earlier (`no_vault`, `vault_moving`, `no_charter`)
  get no pass that tick (known gap: a full cross and recross during a vault move is missed).
- **Worked case** (S-PLAN pool, take profit line 0.00104, sale 250): it fires at `ethReserve` 104.58 (quote 0.00104007 a token).
  After the sale the reserves are {104.32, 100250}: spot 0.0010406, next quote (187 units) 0.0010355, under the line.
  `clearEth = min(0.00104, 0.0010406) × 0.995 = 0.0010348`; spot 0.0010406 is above it, so the latch holds. Others must push
  spot down about 0.56% to clear it.
- **Latch writes never set `updated_at`** (`refusalBackoff` filters on `decisions.createdAt >= card.updatedAt`, `agent.ts:340`).
- In `runCard`, an exit card still latched after the pass skips first, outcome `latched`; the agent state carries
  `clearEth = exit_clear_eth` for its words (§2.3).

### 3.5 Order, churn guard, fail closed
- **Order** (`byTrigger`): `exit.leg === "stop_loss"` → 0, `"take_profit"` → 1, other cards → 2; then `|priceChangePct ?? 0|`
  descending; then input order. The `acted` set still allows 1 intent per token per tick.
- **Churn guard**: the clear pass builds `heldBuys: Set<tokenId>` from stop-loss cards still latched **and either armed or
  paused by the worker** (`status = 'paused'` with `status_note` not null, §3.6). A stop loss the **owner** paused
  (`status_note` null, §4.4) keeps its latch columns but holds no buys: the guard exists to stop the agent's own
  sell-then-buy-back churn, not to overrule an owner who has turned the stop loss off. A buy
  card on a held token skips before the `waiting_approval` query, outcome `stop_loss_hold`, `detail.note` =
  `your stop loss on {SYM} sold; buying is held until the price is back above your stop line`. Recorded as a `card_eval` skip
  only: no intent, no decision, no `status_note`.
- **Fail closed** (after the balance-0 check): `missing_units` → outcome `holding_mismatch`; `unknown_cost` → outcome
  `cost_unknown`. Each sets `status_note` = `exitNoneText(code, …)`, with no status change and no `updated_at`; the first tick
  it no longer applies sets `status_note = null`. 0 intents.
- Contract fact for stage-8 job 3: tokens leave the vault only through `sell`, `ownerSell` or `withdrawToken`, each now scanned.
  A live ERC-20 transfer out can't make balance < held. Stage 8 proves the `withdrawn` path live with `withdrawToken`; the
  mismatch is proved by the worker test where `readWallet` returns a lower balance.

### 3.6 Floor rule and self-pause (exit cards only; replaces the `too_small` skip at `agent.ts:395-398`)
`F = CARD_MIN_SIZE_ETH`.
All values at this tick's spot `pool.priceEth` (`B` = balance in whole tokens):
1. `balance = 0` → pause, `status_note = "Paused: you hold no {SYM} now."`
2. **Whole holding under the floor**: `B × priceEth < F` → pause, `status_note = "Paused: your whole {SYM} holding is worth {eth} ETH, under the 0.00005 ETH least Alter trades."`
   (`{eth}` = `formatEthPrice(B × priceEth)`).
3. `units = sellUnits(balance, sellPct)`.
4. **Floor raise at fire time**: when `units × priceEth < F` → `pct = ceil(F / (B × priceEth) × 100 − 1e-9)`, capped at 100;
   `units = sellUnits(balance, pct)`. The plan raised the share at the line price (§2.10); a price that gapped past a stop
   line makes that share too small, and the worker then sells the smallest share that reaches F instead of pausing just
   when the stop is needed.
5. **Dust**: `(balance − units) × priceEth < F` → `units = balance`, **only when** `balance` (whole units) ≤
   `maxSellUnits(pool, charter.maxSlippageBps)` (core, §2.2, this tick's reserves in whole units). Otherwise `units` stays as
   step 4 left it (the same rule as the plan's dust-kept note, §2.10); the dust left behind later self-pauses under step 2.

Example (worker test): 6 tokens, stop loss at 0.0000188 with the plan's floor share 45%; spot gaps to 0.00001692 (10% under the
line). 45% is worth 0.0000457 ETH, under F, so `pct = ceil(49.25) = 50`: 3 tokens (0.0000508 ETH) are sold, and the 3 left are
not dust.

Pause: `UPDATE cards SET status = 'paused', status_note = $note, updated_at = now() WHERE id = $id AND status = 'armed'`; the latch
is left as is (the churn guard needs it). `deps.log`, outcome `exit_paused`. Intent amount and quote use the final `units`.

### 3.7 Smaller edits
- `agent.ts` `conditionDetail`: for a cost card no `priceChangePct()` and no `windowMin`; emits `cost` (§2.4). Exit legs keep
  `cooldown` and `exposure` (`maxExposurePct = 0`, wait 5).
- `intent.ts` `buildIntent`: the reason uses the `cost_change` detail when present, else `price_change`.
- `orders.ts`, `coach.ts`: unchanged. Chat orders don't latch; a chat sell changes the lots on the next tick.

## 4. API (stage 6)

### 4.1 `GET /exits` (`apps/api/src/routes/exits.ts`, owner only via `requireAccount`)
- `exitRoutes: FastifyPluginAsync<AppDeps & { exitSources?: Partial<ExitSources> }>`, registered in `app.ts` after Watch's routes.
  `cardRoutes` and `habitRoutes` take the same option (`FastifyPluginAsync<AppDeps & { exitSources?: Partial<ExitSources> }>`) and
  pass it on to `readExits` / `exitCardPastLine`; `app.ts` registers all three with no `exitSources`, so the defaults apply.
- `ExitSources`: `events(vault)`, `wallet(vault)`, `pool(token)`, `syncMoves(token, ownTxHashes)`, `withdrawnScanned(vault)`.
  Defaults: `vault_events` rows, `chain.readWallet`, `getPool`, `defaultSyncMoves()` (below; imported from `../exit-moves.js`,
  never `syncLogsCached`), and `select withdrawn_scanned from vault_scans where vault = $vault` (no row → `false`). `readExits`
  uses `{ ...defaults, ...sources }`, so a test that leaves `syncMoves` out gets `defaultSyncMoves`. Tests pass fakes on a bare Fastify, so `deps.ts` and
  `test/helpers.ts` are not touched; one boot test goes through `buildApp`.
- **The real `syncMoves`** (`apps/api/src/exit-moves.ts`, new): `readSyncMoves(token, { from, to }, io?: Partial<SyncMovesIo>)`
  reads the token's pair Sync logs **with `transactionHash`** and returns one `MovePoint` per log, oldest first by
  `(block, logIndex)`: `at` = the block's time (`blockTimestamps`), `price` = `spotPrice(reserveEth, reserveToken, decimals)`,
  `txHash` = `transactionHash` lower-cased (null only when the node gives none). A 0 reserve is left out. It keeps its own
  cache per pair (one block interval, `BoundedCache` of `SYNC_MOVES_CACHE_PAIRS` = 50; a later read asks only for the blocks
  after the cached ones). It never uses `syncLogsCached`, whose cache is shared with `readPoolPriceSeries` and drops hashes.
  `SyncMovesIo` = `{ pairOf, blocks, logs, times }`; defaults: `getToken` + `findPair`; `startBlockCached(from) + 1n` and
  `blockAtOrBefore(to)` clamped to `getBlockNumber()`; `getLogsChunked` over `client.getLogs({ address: pair, event: syncEvent })`;
  `blockTimestamps`. `defaultSyncMoves(io?)` = `(token) => readSyncMoves(token, { from: now − 3 days, to: now }, io)`.
  All imports come from `@alter/chain`'s index as it is; `packages/chain` is not changed for this.
- `readExits(deps, accountId, sources?)` is exported and shared by `/exits`, `/habits` and chat.

Steps: no vault → `{ plans: [], none: [], computedAt }`. **`withdrawnScanned(vault)` false → no plan at all**: `plans: []`, and
`none` lists every token with balance > 0 as `{ reason: "cost_pending", text: exitNoneText("cost_pending", …) }` (FIFO is
not trusted, so never `missing_units` or a wrong average). Otherwise: read events, wallet, latest Charter. Tokens = wallet tokens with
balance > 0 plus tokens with FIFO held > 0. Per token in parallel: pool, `typicalMovePct`, then `exitPlan` with `legs` = the
missing legs. Reply:
```ts
interface ExitsResponse {
  plans: ExitPlan[];        // by heldUnits × priceEth, highest first
  none: { tokenId: string; tokenSymbol: string; reason: Exclude<ExitNoneReason, "no_holding">; text: string }[];
  computedAt: string;
}
```
- Every symbol in a reply or refusal comes from the pool's `symbol`; with no pool, from `deps.tokenSymbol(token)` (the arm and
  dismiss 404 too).
- A leg is **present** (left out of `legs`) when an exit card with that `exit.leg` on the token is `armed` or `pending_allow`,
  or `paused` with `status_note` null (paused by the owner). A self-paused card does not count, so after a re-buy that leg is offered again.
- A token is in neither list when: its holding is 0; both legs are present; or a dismissal exists with
  `(last_buy_block, last_buy_log_index) ≥ plan.lastBuy`.
- **X/Y cache**: per `${vault}:${token}`, 10 min, `BoundedCache` of 200; concurrent reads share one fetch. `BoundedCache`
  (`apps/api/src/lru.ts`) has no TTL, so each entry stores `{ at: Date.now(), move }` and is treated as missing when
  `Date.now() − at > 600_000`. Use `Date.now()`, never `performance.now()`: the test fakes only `Date`
  (`vi.useFakeTimers({ toFake: ["Date"] })`). A `syncMoves` that
  fails or takes over 5 s gives `move: null` (basis `default`) and is not cached. Pools, quotes and balances are never cached.
- **Budget**: ≤ 1.5 s warm, ≤ 6 s cold. Tested in stage 6 with fake sources that wait (`exits.test.ts`, "GET /exits latency"):
  4 tokens, pool 300 ms, `syncMoves` 1.5 s → cold < 6 s (only possible with the tokens read in parallel; one after the other
  is 7.2 s), warm (X/Y cached) < 1.5 s; a `syncMoves` of 7 s → the reply comes by about 5 s with `basis: "default"`. Measured
  live again in stage 8.

### 4.2 `POST /exits/:token/arm`
Body (zod strict): `{ legs: ExitLegName[] (1–2, unique), edits?: { takeProfitPct?, stopLossPct?, sellPct? }, confirmSellNow?: boolean }`.
The server works out the plan again; the client never sends lines or costs. Refusals, in order:
1. Bad body → 400 with `plainIssues`.
2. Banned → 409 `Your Charter bans this stock. Take it off the banned list first.`
3. No plan: a `none` reason → 409 with its `text`; no holding → 404 `You hold no {symbol} in your vault, so there is no exit plan to arm.`
4. A present leg → 409 `Your {symbol} {take profit|stop loss} card is already on.`
5. `exitEditIssues(edits, planWithoutEdits, legs)` non-empty → 400 with the first message.
6. A leg `pastLine` after the edits, without `confirmSellNow: true` → 409 `{ error: "{that leg's past-line note} Tap Sell now and arm to go ahead.", pastLine: leg }`.

Then one transaction: `assertCanArm` takes the owner lock; armed + `legs.length` > `MAX_ARMED_CARDS` (10) → 409
`You can have 10 cards on at once. Arming {n} needs {n} free; {free} left. Pause one first.` For each leg in body order: insert
the leg's `card` with `exit = { leg }`, `habit = null`, `status = allowed ? "draft" : "pending_allow"`; `assertCanArm(tx, owner, rule, id)`;
when allowed, `armCard(tx, row)`. Then `charterAllowToken` once.
Reply 201 `{ parts: [{ card: CardRow & { tokenSymbol, sentence }, calls: Call[] }] }` in body order; `parts[0].calls` holds the
single `setTokenAllowedCall` when one is needed, the other part's `calls` is `[]`.

### 4.3 `POST /exits/:token/dismiss`
No body. The plan is worked out as for arm (missing legs only, dismissals ignored). Refusals, in order:
1. Banned → 409 `Your Charter bans this stock. Take it off the banned list first.`
2. A `none` reason (`missing_units`, `unknown_cost`, `no_legs`, `no_price`, `cost_pending`) → 409 with its `text`.
3. No holding (`no_holding`) → 404 `You hold no {symbol} in your vault, so there is no exit plan to arm.`
4. Both legs present (§4.1) → 409 `Nothing to dismiss: both lines are on.`
Otherwise upsert `exit_dismissals` with the plan's `lastBuy`; reply `{ dismissed: { tokenId, lastBuy } }`. A later
`swapped` buy of the token brings the plan back.

### 4.4 Changes to existing api code
- **`sameRule`** (`cards.ts:61-67`): `Rule = Pick<CardRow, "conditions" | "action"> & { exit?: { leg } | null }`; adds
  `a.conditions.costChangePct === b.conditions.costChangePct && (a.exit?.leg ?? null) === (b.exit?.leg ?? null)`.
- **`assertCanArm(tx, owner, rule, exceptId?, symbol?)`** also selects `exit`. After the `sameRule` check and before the
  10-card check: when `rule.exit` is set and another armed card (≠ `exceptId`) has the same token and the same `exit.leg` →
  409 `Your {symbol} {take profit|stop loss} card is already on.` (`symbol` from `deps.tokenSymbol`; every caller that arms an
  exit card passes it). It runs under the owner lock, so the api never reaches the `cards_owner_exit_leg` index (no 500).
- **`armCard`**: when `card.exit` is set, the update that sets `status = 'armed'` also sets `exit_latched = false`,
  `exit_line_eth`, `exit_clear_eth`, `exit_latch_block` and `status_note` = null (§3.1). Window cards: unchanged.
- **`POST /cards`**: after the body parses, `isCostCard(input.conditions)` → 400
  `A card that sells against what you paid comes only from an exit plan. Arm it under When to sell.` Nothing is saved. The
  same refusal covers Watch's `once` cards (same body, `once: true`): the check runs before any `once` handling, so a
  cost card never gets `once`. `CreateBodySchema` itself is unchanged.
- **`PATCH /cards/:id/status`**: `StatusBodySchema` = `{ status: "armed" | "paused", confirmSellNow?: boolean }`. Pausing a
  window card is unchanged. **Pausing an exit card** keeps the latch columns and sets `status_note = null` (no other change), so
  an owner-paused card is always "paused with `status_note` null" (§4.1, a present leg). Because its note is null, an
  owner-paused stop loss no longer holds buy cards on its token (§3.5 churn guard), although its latch is kept. Without this, a fail-closed card
  (`holding_mismatch` / `cost_unknown` note, still armed) paused by its owner would look self-paused, its leg would be offered
  again, and re-arming the old card would then hit the leg check. Re-arming an exit card: first
  `exitCardPastLine(deps, owner, card, sources)` (`routes/exits.ts`); when it gives `pastLine` and `confirmSellNow !== true` →
  409 `{ error: "{sym} is already {p}% {below|above} what you paid: arming the {stop loss|take profit} sells {s}% at once. Tap Sell now and arm to go ahead.", pastLine: leg }`
  (the past-line note of §2.10 plus the same tail as `/exits/:token/arm`), and nothing changes. Then `armCard` (with
  `replaceHabit: false`, since `habit` is null), which runs the leg check and resets the exit columns. **Yes, re-arm needs the
  pastLine confirmation**: an exit card is never armed quietly past its line.
- **`POST /cards/:id/confirm`** (a `pending_allow` card, after the signature): the body is parsed with a local
  `ConfirmInputSchema.extend({ confirmSellNow: z.boolean().optional() })` (core's `ConfirmInputSchema` is unchanged; `wallet.ts`
  uses it). For an exit card, after the allow check and before `armCard`: `exitCardPastLine`; `pastLine` and
  `confirmSellNow !== true` → the same 409 as re-arm (`… Tap Sell now and arm to go ahead.`, `pastLine: leg`), and the card stays
  `pending_allow`. The price can cross the line in the minutes between arm and signature, so the arm-time confirmation does not
  carry over by itself; the web resends it (§6).
- **`exitCardPastLine(deps, owner, card, sources?)`**: `exitPlan` for the card's token with `legs: [card.exit.leg]` and
  `edits: { takeProfitPct | stopLossPct: |costChangePct|, sellPct: action.sellPct }`, ignoring which legs are present and any
  dismissal. Returns `{ pastLine, p, sellPct }` of that leg, or `null` when there is no plan (any none reason, or the leg is
  dropped). On `null` nothing is checked: the worker's fail-closed rules (§3.5, §3.6) decide. When `withdrawnScanned(vault)` is
  false it throws `HttpError(409, exitNoneText("cost_pending", …))`, so re-arm, confirm and an armed edit refuse with that text
  and change nothing until the backfill is done (the worker would only skip with `cost_pending`, then sell quietly).
- **`POST /cards/:id/edit`**: `EditBodySchema` = `{ priceChangePct?, costChangePct?, sizeAmount, minMinutesSinceLastTrade }.strict()`,
  exactly one of the first two.
  `EditBodySchema` also takes `confirmSellNow?: boolean` (used by cost cards only).
  - Cost card: needs `costChangePct`; `priceChangePct` → 400 `This card sells on what you paid, not on a move in a time window.`
    Sign follows `exit.leg` (`+|v|` take profit, `−|v|` stop loss). Bounds: `exitBoundIssues({ takeProfitPct | stopLossPct: |v|, sellPct: sizeAmount }, takeProfitFloorPct(latest Charter's maxSlippageBps ?? null))`,
    first message → 400. It needs no plan and no holding. The edit route **skips** two checks of `exitEditIssues`: "not arming"
    (the leg is fixed) and `minSellPct` (the worker's floor rule, §3.6, sells 100% or self-pauses with a note).
  - **Past the line**: when the card is `armed`, `exitCardPastLine` with the new numbers; `pastLine` and
    `confirmSellNow !== true` → 409 `{ error: "{sym} is already {p}% {below|above} what you paid: with this line the {stop loss|take profit} sells {s}% at once. Tap Sell now and save to go ahead.", pastLine: leg }`,
    and nothing changes. A `paused` card is not checked (it is checked when re-armed). `null` → no check.
  - Then: `maxExposurePct` stays 0. Never sets `windowMin` or `priceChangePct`; resets the exit columns (§3.1); never changes `exit`.
  - Window card sent `costChangePct` → 400 `This card fires on a move within {windowMin} minutes, not on what you paid.`
  - The coach's resize (`coach.ts:103`) is unchanged (buys only).
- **Filters that skip exit cards**: none to add. The `armCard` `replaceHabit` update (`cards.ts:99-110`) and the
  `/habits/reject` pause update in `saveDecision` (`habits.ts:290-297`) already filter on `isNotNull(cards.habit)`, and exit
  cards have `habit = null`, so neither touches them. Do not add `isNull(cards.exit)`. The api test
  `/habits/reject and replaceHabit leave an armed stop loss armed` stays as a **regression guard** (it goes green once the
  stage-5 columns exist); it is not a stage-6 gate item.
- **`routes/habits.ts:47-49`** `EditSchema`: `.partial().extend({ costChangePct: z.undefined() })`. `:119` reads
  `cardTrigger(draft.conditions)`.
- **`FoundHabit.exit?: ExitPlan | null`**: set only when `isOwner && deps.db`, on a `side === "buy"` habit whose token has a
  plan, from `readExits(deps, owner, opts.exitSources)` (`habitRoutes` takes `exitSources`, §4.1). A throw gives `exit: null`; `/habits` never fails because of it. Another account's habits never carry it.

## 5. Chat (stage 6, `routes/chat.ts`, named lines only, after Watch's prompt edits)
- `ChatBlock` gains `{ kind: "exit_plan"; plans: ExitPlan[] }`.
- Tool `show_exit_plan`, input `{ token: string | null }` (symbol or address; null = every stock held; required, nullable).
  Description: "Shows when to sell each stock the owner holds: a take profit and a stop loss line against what they paid, from
  code, each with Arm, Change numbers and Dismiss. Null token: every stock held."
- It calls `inject("GET", "/exits")`, filters by `tokenSymbol` (case ignored) or `tokenId`, and returns
  `{ shown: "exit_plan", plans: [{ tokenSymbol, avgCostEth, basis, legs: [{ leg, linePct, sellPct, pastLine, asks }], notes }], none, note }`
  with note = `SHOWN` + " Use only these numbers. Never call them a forecast." It emits 1 block only when `plans.length > 0`;
  otherwise note = "No exit plan: say why in one sentence from `none`, or that the owner holds no {token}." It writes 0 rows.
- `STEP_LABEL.show_exit_plan` = "Working out when to sell". `chat.ts:253` type: the trigger fields optional.
- **`read_cards`** (`chat.ts:441-442`): for a cost card each entry adds `costLinePct: c.conditions.costChangePct` and
  `trigger: "against what you paid"`, and has no `triggerMovePct` or `windowMinutes` keys. Window cards: unchanged (no
  `costLinePct`, no `trigger`).
- **`read_replay`** (`chat.ts:525-542`): right after the card is found (before the history and vault checks), when
  `isCostCard(card.conditions)` it returns `{ content: JSON.stringify({ card_id, replay: null, note: "An exit card has no replay: it sells against what you paid." }) }`
  and never calls `replayCard` (which throws for a cost card, §2.6). This call site never names `priceChangePct` or
  `windowMin`, so the grep of §7 missed it; §7 now lists every `renderCard` / `replayCard` caller too.
- System prompt, anchored by text:
  1. In the blocks list, after "show_coach (what the owner is doing wrong, each with the fix and Apply), " insert
     "show_exit_plan (when to sell each stock the owner holds: take profit and stop loss lines against what they paid, each with Arm, Change numbers and Dismiss), ".
  2. After the "What am I doing wrong?" line add: `- "When should I sell tAAPL?", "stop loss", "take profit", "exit plan": call show_exit_plan with the stock, or null for every stock held. Say in one sentence what the plan does, using only its numbers; never call them a forecast.`
  3. "Never talk about profit, loss, returns or gains. Alter reports counts and decisions only." becomes "Never talk about
     profit, loss, returns or gains, except to repeat an exit plan's lines exactly as show_exit_plan gave them ("4% above what you paid"). Alter reports counts and decisions only."

## 6. Web (stage 7)
- `lib/types.ts`: `CardConditions` gets `priceChangePct?`, `windowMin?`, `costChangePct?`; mirror `ExitPlan`, `ExitLeg`,
  `ExitsResponse`, `ExitLegName`; `CardRow.exit?: { leg } | null`, `statusNote?: string | null`.
- **`ArmRequest.path`** (`arm/model.ts`) adds `` `/exits/${string}/arm` ``, plus `exitLeg?: ExitLegName`.
  `exitArmRequests(plan, legs, edits, confirmSellNow)` returns one request per leg: same `path`, `body = { legs, edits?, confirmSellNow? }`,
  `draft` = that leg's card, `own: true`, `exitLeg`.
- `armCopy` title: "Arm your exit plan" (two legs), "Arm take profit" / "Arm stop loss" (one). Source line: "Alter worked these
  lines out from what you paid and {symbol}'s typical move. They are not a forecast, and every sale passes your Charter."
- **`ArmTray.prepare`**: when `requests[0].request.path` starts with `/exits/`, it sends **one** POST with `requests[0].request.body`
  and pushes each `parts[i]` as `ArmPart { cardId, calls, armed: status === "armed" }`; `requests[i]` matches `parts[i]` by leg
  order. `pending_allow`: 1 call → 1 signature, then `confirmAll` posts `/cards/:id/confirm` per part with `{ txIds }`, plus
  `confirmSellNow: true` when the arm body had it. A confirm 409 with `pastLine` (the price crossed the line while signing) shows
  its `error` and **Sell now and arm**, which posts that confirm again (same `txIds`, no new signature) with
  `confirmSellNow: true`. A retry re-POSTs only when `parts` is empty.
- **Reading a 409 body** (`lib/client.ts`): `api()` still throws an `Error` whose `message` is `errorMessage(status, body)`,
  and the error also carries `status: number` and `body: unknown` (the parsed JSON). Callers read
  `(err as { body?: { pastLine?: ExitLegName } }).body?.pastLine`; every existing caller, which reads only `message`, is
  unchanged. Tests build such an error as `Object.assign(new Error(text), { status: 409, body: { error: text, pastLine: leg } })`.
- **`ExitPlanCard`** (`components/exits/exit-plan-card.tsx`, `data-testid="exit-plan"`), props
  `{ plan: ExitPlan; done?: ExitDone; onDone(tokenId, what: "armed" | "dismissed", cardIds?: string[]): void; pending?: PendingArm | null; onPending(p): void; compact?: boolean }`.
  Shows `TokenMark`, each leg's `sentence`, then leg notes and plan `notes` in order in `text-sub`; a past-line note in
  `text-ink` with `data-testid="past-line"`.

| State | What shows |
|---|---|
| `idle` | **Arm both** (primary, 2 legs only); **Arm take profit only** / **Arm stop loss only** (secondary; the primary when 1 leg); **Change numbers**; **Dismiss** |
| `confirm` (a `pastLine` leg chosen) | the note, **Sell now and arm** (sends `confirmSellNow: true`), **Cancel** |
| `pending` | "It still needs your signature to allow {symbol} in your vault." and the pill "Sign to finish" |
| `armed` | "Armed. Alter sells {pct}% of your {symbol} when it crosses a line, once per crossing." |
| `dismissed` | "Hidden until you buy {symbol} again. Nothing was traded." |
| `error` | the api's sentence, in `text-refuse` |

- **Change numbers**: `ExitEditTray` (`components/exits/exit-edit-tray.tsx`, built from `Tray` and `NumberField`), title
  "Change numbers", fields "Take profit at" … "% above what you paid", "Stop loss at" … "% below what you paid",
  "Share of your {symbol} to sell" … "%". Fields start at the plan's numbers: take profit = the `take_profit` leg's `linePct`,
  stop loss = `|stop_loss linePct|`, share = `legs[0].sellPct`; a field for a leg not in the plan is not shown. Client checks
  use the `exitEditIssues` messages. Save keeps `edits` for the arm request: **`edits` holds only the fields whose value differs
  from the value the field started with, and is left out of the body when none differs** (`{ legs, edits: { takeProfitPct: 10 } }`).
- **Your cards**: an exit card's pencil opens `EditTray` with `mode="exit"`: label "Sell when it is", unit "% above what you paid"
  or "% below what you paid", the wait field stays; posts `{ costChangePct, sizeAmount, minMinutesSinceLastTrade }`. A 409 with
  `pastLine` shows its `error` and a **Sell now and save** button that posts the same body plus `confirmSellNow: true`. Turning a
  paused exit card back on works the same way: a 409 with `pastLine` shows the error and **Sell now and arm**.
- **Placement**: (1) Suggestions tile: section `data-testid="exits"` titled **When to sell**, below "Fix this" and Watch, above
  the suggestion rows; loads `/exits` on mount and every 60 s; a failed fetch leaves it as it was; hidden with 0 plans.
  (2) Habits page: `HabitCard` renders `found.exit` below its buttons under the line "…and sell it when…" (`data-testid="habit-exit"`),
  as one compact `ExitPlanCard`, only when `found.exit` is set and `found.habit.side !== "sell"`. `HabitCard` keeps that card's
  `done` and `pending` in its own state (no new props). `lib/types.ts` `FoundHabit` gains `exit?: ExitPlan | null`.
  (3) Chat: `BlockPayload` and `Block` get `exit_plan` (`{ type: "exit_plan"; id; plans; done?: Record<string, ExitDone>; pending?: Record<string, PendingArm> }`),
  `blockFromPayload` and `message.tsx` render `ExitPlanBlock`; `blockNote`: "(Showed the exit plan for {symbols}: {leg sentences}. The owner armed {x}. Dismissed {y}.)".
  The chat habits block does not show `exit`.
- **Wording** (exact):
  - `account-bar.tsx:42`: "Alter reads the trades this wallet and its vault made on Base Sepolia and finds the buys and sells it repeats. For each stock you hold, it also suggests when to sell. Nothing is signed."
  - `habits-block.tsx:51` `sub`: "Alter looks for a stock bought at least 5 times after a drop of 0.2% or more, or sold as often after a rise."
  - `habits-place.tsx:475`: "Alter looks for a stock bought at least 5 times after a drop of 0.2% or more, or sold as often after a rise. None was, so there is no habit card yet. Each stock you hold still gets a plan for when to sell, under Suggested by Alter on your dashboard."

- **Agent console** (exact; ETH with core `formatEthPrice`, percents with sentence.ts `pct`):
  - `model.ts`: `export function costLines(events: AgentEvent[], tokenId: string): { cardId: string; lineEth: number; linePct: number }[]`:
    for each `cardId`, the newest `card_eval` of that token with `detail.cost` and `cost.lineEth !== null`; sorted by
    `linePct` ascending (stop loss first). No cost eval → `[]`.
  - `price-panel.tsx`: one flat line per `costLines` entry, labelled `costLineLabel(line)` (exported from `model.ts`):
    `Sells at {formatEthPrice(lineEth)} ETH ({pct(linePct)} vs. what you paid)`, e.g. `Sells at 0.0000188 ETH (−6% vs. what you paid)`.
  - `sentence.ts` `card_eval`: when `detail.cost` is set and the outcome is `trigger`, `no_trigger` or `latched`:
    `{s}: sale {formatEthPrice(priceEth)} ETH vs. line {formatEthPrice(lineEth)} ETH ({pct(linePct)}) · {latched ? "already sold at this line" : pass ? "trigger" : "no trigger"}`
    (`priceEth` null → `{s}: no sale price vs. line …`; `lineEth` null → `… vs. line unknown ({pct(linePct)}) …`). E.g.
    `ACME: sale 0.0000185 ETH vs. line 0.0000188 ETH (−6%) · trigger`.
  - New `OUTCOME` texts: `stop_loss_hold` → `detail.note` with its first letter upper-cased (no note → `Your stop loss on {s} sold, so buying is held`);
    `latched` without `cost` → `{s} card already sold at its line`; `holding_mismatch` → `{s} card is not selling: the vault holds a different amount than its trades add up to`;
    `cost_unknown` → `{s} card is not selling: what you paid is unknown`; `exit_paused` → `{s} card paused itself: the holding is gone or too small`;
    `cost_pending` → `{s} card waits while Alter reads the vault's past withdrawals`.
  - `OUTCOME_LABEL`: `latched` "Sold at line", `stop_loss_hold` "Buys held", `holding_mismatch` "Holding mismatch",
    `cost_unknown` "Cost unknown", `exit_paused` "Paused itself", `cost_pending` "Reading withdrawals".

## 7. Call sites of `priceChangePct` / `windowMin`
From the grep over `apps/ packages/ scripts/` (127 lines; tests and `.vitest` left out). "Window" = reads `cardTrigger(c)` and keeps today's behaviour.

| file:line | Cost-card branch |
|---|---|
| packages/core/src/schemas.ts:69-87 | §2.1 |
| schemas.ts:293 (`Habit.windowMin`) | none: habits are always window |
| core/match.ts:13-42 | §2.3; `priceChangePct()` stays, window branch only |
| core/render.ts:11,13 | §2.5 |
| core/replay.ts:41,57 | throws for cost cards, §2.6 |
| core/suggest.ts:88 `ruleKeyOf` | §2.6: window key unchanged; cost appends `|cost:{pct}|{leg}` |
| suggest.ts:94-101,170-171 | window only; `?? 0` in the compare |
| core/habits.ts:3,49-75,162-197,225,296 | habit and window maths; no change (`fifoTake` replaces 119-129) |
| habits.ts:345-357 `habitToCard` | window cards; no change |
| core/agent-events.ts:114 | `trigger` stays optional; `cost` and `note` added, §2.4 |
| core/answer.ts:11-12 (Watch) | its own `windowMin`; `*_if` cards are window cards; no change |
| core/index.ts:4 | exports `cardTrigger`, `isCostCard`, `cardTriggerIssue`, `ExitLegName`, and `exits.js` |
| apps/worker/src/agent.ts:28,283,286 `conditionDetail` | cost: no `priceChangePct()`; emit `cost`, no `trigger` (§3.7) |
| agent.ts:352-361 `windowStart`, revoked once-per-dip | cost: no window, no `pricePoints`; latch replaces the window; §3.3 |
| agent.ts:904-907 `byTrigger` | §3.5 order; type param drops `priceChangePct: number`; key `Math.abs(c.priceChangePct ?? 0)` |
| apps/api/src/compile.ts:21,96,149,187-188 | LLM compile makes window cards only; no change |
| api/routes/cards.ts:34 `EditBody` | §4.4: adds `costChangePct`, exactly one of the two |
| cards.ts:43 `CreateBody` | schema unchanged (`.extend` keeps the refine); the route refuses `costChangePct` with a 400 (§4.4) |
| cards.ts:61-67 `sameRule` | §4.4 |
| cards.ts:74-90 `assertCanArm`, 96-114 `armCard` | §4.4: leg check with its 409; reset of the exit columns (§3.1) |
| cards.ts:295-306 `PATCH /cards/:id/status` | §4.4: `confirmSellNow`; pastLine check before re-arming an exit card |
| cards.ts:340-342 edit | §4.4 cost branch: `costChangePct` with the card's sign; never sets `priceChangePct` |
| api/routes/chat.ts:253 | trigger fields optional |
| chat.ts:441-442 `read_cards` | §5: `costLinePct`, `trigger: "against what you paid"`; window fields left out when undefined |
| chat.ts:525-542 `read_replay` (calls `replayCard`) | §5: a cost card returns `{ card_id, replay: null, note: "An exit card has no replay: it sells against what you paid." }` before `replayCard` |
| api/routes/habits.ts:47-49 `EditSchema` | §4.4: `.extend({ costChangePct: z.undefined() })` |
| habits.ts:119 | `cardTrigger(draft.conditions)` for the narrowed type |
| habits.ts:336 | habit cards only; no change |
| web app/(app)/chat/blocks/habits-block.tsx:125 | habit drafts are window; `windowMin ?? 0` only if the types force it |
| web app/(app)/chat/chat-lib.ts:34 | `HabitEdit` window only; no change |
| web components/agent-console/model.ts:220-239 `triggerLine`, `ruleFromEvals` | cost: no window line; `ruleFromEvals` skips evals without `detail.trigger` (as today); add `costLines` (§6, agent console) |
| agent-console/price-panel.tsx:55,140 | cost: a flat line per `costLines` entry, label from `costLineLabel` (§6, agent console) |
| agent-console/sentence.ts:167-168 | `detail.cost` branch and the new outcomes, exact texts in §6 (agent console) |
| web components/arm/model.ts:37 | habit edits only; no change |
| web components/dashboard/your-cards.tsx:253 | cost card opens `EditTray mode="exit"` (§6); a window card passes `windowMin ?? 0` |
| web components/habits/edit-tray.tsx:13,25,58,83,88 | `mode="exit"` (§6) |
| habits/habit-detail.tsx:78,92,227,256 | habits and window drafts; no change |
| habits/habits-place.tsx:330,469 | `sameConditions` (468–469) adds `costChangePct` |
| habits/make-card-tile.tsx:216-217 | the equality adds `costChangePct`, or the tile filters out cost cards |
| habits/make-card.ts:46-92 `formFromDraft`, `cardFromForm` | window only; guard `formFromDraft` with `isCostCard` |
| habits/model.ts:10,21,29,50,73,83 | habit edits, window; no change |
| web lib/card-size.ts:27 `moveWord` | unchanged function; callers pass `costChangePct` for cost cards (`moveWord(4)` "Rise" = take profit, `moveWord(-6)` "Drop" = stop loss), never `priceChangePct ?? 0` (which gives "Rise" for a stop loss) |
| web lib/habits.ts:67-119 `EditForm` | habit drafts only; no change |
| web lib/types.ts:80-81 `CardConditions` | §6 |
| types.ts:225 (`Habit.windowMin`) | no change |
| scripts/base-smoke-run.ts:434-572 | window cards only; no change |
| scripts/smoke-run-lib.ts:18,155,434,473-481 | window only; local type keeps both required; no change |

**Every other `renderCard` / `replayCard` caller** (grep `renderCard\|replayCard` over `apps/ packages/ scripts/`, tests
left out). `renderCard` handles cost cards itself (§2.5), so a caller needs no branch; `replayCard` throws on one (§2.6), so
each of its callers must never pass a cost card.

| file:line | Call | Cost-card branch |
|---|---|---|
| apps/api/src/compile.ts:195 | `renderCard` | none: compile makes window cards only |
| api/routes/activity.ts:305 | `renderCard` | none: renders an exit card's cost sentence |
| api/routes/approvals.ts:172 | `renderCard` | none: an exit card's ask shows its cost sentence |
| api/routes/cards.ts:177, 198 | `renderCard` | none: the edit's new `sourceText` and the list sentence come out in cost words |
| api/routes/decisions.ts:50 | `renderCard` | none |
| api/routes/habits.ts:137, 234, 353 | `renderCard` | none: habit cards are window cards |
| api/routes/habits.ts:138, 270 | `replayCard` | none: `draft` and the `saveDecision` card come from a habit (window); `EditSchema` refuses `costChangePct` (§4.4) |
| api/routes/suggestions.ts:37, 106, 116 | `renderCard` | none: suggestions are window cards |
| api/routes/chat.ts:542 `read_replay` | `replayCard` | **§5: returns `replay: null` for a cost card first** |
| core/suggest.ts:134 `scoreRule` | `replayCard` | none: `candidateRules` makes window rules only (§2.6) |
| web components/arm/model.ts:97 | `renderCard` | none: an exit leg's draft renders its cost sentence |
| web habits/make-card.ts:96 | `renderCard` | none: the make-card form builds window cards only |
| web habits/model.ts:37 | `renderCard` | none |
| web habits/model.ts:102 | `replayCard` | none: `found.draft` is a habit draft (window) |

## 8. Fixtures and sample jobs

**Real** (`packages/core/src/__fixtures__/exits/`, vault `0x1dcb27a8fbbca3d5063ae59af2c9771dbd3c768d`, block 70,898,888; tests
read the JSON, never the chain). Decimals 8. No owner trades, no withdrawals, no deposits; `unknownCostUnits = 0` for all.

| Token | Buys | Sells | heldUnits | remainingCostWei | avgCostWeiPerWhole | usualSellPct (pct, sells) |
|---|---|---|---|---|---|---|
| tAAPL | 19 | 6 | 1152231 | 87017829482511131 | 7552116674738930908 | 25, 6 (median 24.9999) |
| tNVDA | 17 | 7 | 248326 | from `expected.json` | 21948065232803370972 | 25, 7 (median 24.9998) |
| tTSLA | 12 | 3 | 3504170 | from `expected.json` | 2693312634313910455 | 25, 3 (shares 24.9999, 25, 24.9999) |

Open lots, per-sell held-before, cost taken and share are in `expected.json`, and the tests compare them field by field.

**Synthetic** (`packages/core/src/__fixtures__/exits/synthetic.ts`, token `T = 0x00000000000000000000000000000000000000aa`,
symbol `tTEST`; events as `(block, logIndex)`):

| Name | Events | Expected |
|---|---|---|
| `S-FIFO` (decimals 0) | (1,0) swapped in 10 wei out 3; (2,0) swapped in 7 out 2; (3,0) sold 2 for 9 | lots `[{1, 4}, {2, 7}]`, fifo 3, cost 11, avgCostWeiPerWhole 3 |
| `S-WD` (decimals 0) | S-FIFO + (4,0) withdrawn 1 | lots `[{2, 7}]`, fifo 2, cost 7, avgCostWeiPerWhole 3; balance 2 → `ok`; 3 → unknown 1, known 2, `ok`; 5 → unknown 3, `unknown_cost`; 1 → missing 1, `missing_units` |
| `S-OVERSELL` (decimals 0) | (1,0) swapped 10 wei → 3; (2,0) swapped 7 → 2; (5,0) sold 6 | fifo 0, avg null; balance 0 → `none`; balance 1 → unknown 1, `unknown_cost` |
| `S-SHARE` (decimals 0) | (1,0) swapped 1000; (2,0) sold 100; (3,0) swapped 100; (4,0) sold 500; (5,0) sold 100; (6,0) sold 1000 | shares 10, 50, 20 (the 1000 sell is left out) → `{ pct: 20, sells: 3 }` (mean 26.7, first 10 would differ); events (1)–(4) only → `{ pct: 30, sells: 2 }` |
| `S-SHARE-WD` | (1,0) swapped 1000; (2,0) withdrawn 500; (3,0) sold 100 | `{ pct: 20, sells: 1 }` |
| `S-PLAN` (decimals 0) | (1,0) swapped 1 ETH (1e18 wei) → 1000; balance 1000; pool `{ ethReserve: 100, tokenReserve: 100000 }`; charter `{ bannedTokens: [], maxTradeAmount: 1, maxSlippageBps: 100 }`; move null | floor 1.8; X 4, Y 6; share 25 (default), sellUnits 250; TP line 0.00104, saleEth 0.26; SL line 0.00094, saleEth 0.235; quote/token 0.00099452…; pastLine null; asks false; legs order `[stop_loss, take_profit]` |
| `S-SMALL` (decimals 8, charter null, pool `{13, 100}`) | held 100000 raw at cost 1.3e14 wei (avg 0.13) | TP share 37 (`floor`), SL share 41 (`floor`) |
| `S-DUST` | held 60000 raw at cost 7.8e13 wei | TP and SL share 100 (`all`) |
| `S-TINY` | held 30000 raw at cost 3.9e13 wei | `no_legs`, reason = both "too small" texts joined |
| `S-DUST-THIN` | S-DUST's holding; pool `{ ethReserve: 0.0091, tokenReserve: 0.07 }` (spot 0.13); charter `{ bannedTokens: [], maxTradeAmount: 1, maxSlippageBps: 100 }` | `maxSellUnits` 0.00049644 (82.7% of 0.0006): TP share 62, SL 69 (`floor`, not `all`), sellUnits 37200 / 41400, each with the floor note then the dust-kept note (`{L}` 1) |

Moves fixture `M6`: start `2026-01-01T00:00:00Z`; for window k = 0..5, point A at `+4h·k + 10 min` repeats the previous
point's price (100 for the first; hash null), point B at `+20 min` is A × 1.02 (hash `0xo{k}`, others). Windows 0–3 also get
point C at `+30 min`, B × 1.10 (hash `0xOWN{k}` upper case; the own set holds `0xown{k}`).
Expected `{ medianPct: 2, windows: 6 }`. `M5` = windows 0–4 only → null. `M0` = 6 windows each with others steps 100 → 102 → 100 → null.

**Sample jobs** (stage 8, live; numbers to match). Stage-8 mover runs hold **MOVER_LOCK** (`MOVER_LOCK_KEY = 0x414c4d56`,
defined in `docs/watch/contract.md`; the mover takes it with `pg_advisory_lock` before it sends), or the Watch follower is
stopped for the run. Never send with the mover key while the follower runs without the lock.
1. **tAAPL (19 buys, 6 sells)**: heldUnits 1152231, avg cost 7.55 ETH a token (`avgCostWeiPerWhole` 7552116674738930908), share 25
   from 6 sells, note "You usually sell 25% of your tAAPL (median of 6 sells)." Basis stated. Arm both → 2 parts. Mover pushes the
   quote past X plus the sale's impact: exactly 1 sell (tx hash, held before and after), latch on, with `exit_clear_eth` logged;
   3 more ticks, 0 sells (the latch holds although the next quote is under the line); others push spot under the stored
   `exit_clear_eth`, then up past X again: 1 more sell. Chat transcript of "when should I sell tAAPL?" with the block. Change numbers (X
   edited) on arm, Dismiss, one small tAAPL buy: the plan returns.
2. **tTSLA (12 buys, 3 sells of 455,333, 341,500, 260,869)**: share 25 from the median 24.9999 of the 3 sells, `shareFrom: "usual"`,
   note "(median of 3 sells)". The median rule itself is proved by `S-SHARE`. Screenshot beside the tTSLA buy habit if one is found.
3. **tNVDA (17 buys, 7 sells, held 248326, avg 21.9 ETH a token)**: mover buys, then pushes down past Y → `pastLine: "stop_loss"`
   and the warning; arm asks "Sell now and arm" first. `withdrawToken` of a little tNVDA → stored as `withdrawn`, lots shrink. A
   sold-out stock: no plan, and an armed leg self-paused with `status_note`. Balance < held is proved by the worker test (§3.5).

## 9. Acceptance tests
Written now, before building. Stage-3 gate: each runs red against stubs that export every name in this file and throw
`Error("not implemented: {name}")` (for example `not implemented: readExits`), or against a missing stage-5 column
(`column "exit" of relation "cards" does not exist`). Existing tests stay green at every stage.

### Stage 4 — core
**`packages/core/src/exit-schema.test.ts`**
- `parses a stored window card unchanged` (and `canonicalJson` byte-identical)
- `rejects no trigger with TRIGGER_NONE`
- `rejects both triggers with TRIGGER_BOTH`
- `rejects windowMin alone with TRIGGER_HALF`
- `rejects a cost trigger on a buy with TRIGGER_COST_BUY`
- `rejects costChangePct 0, above 200, below −50`
- `CardInputSchema.extend().strict() keeps the trigger rule`
- `CardConditionsSchema.partial() does not throw`
- `cardTrigger gives take_profit for +4 and stop_loss for −6`
- `renderCard cost sentences, take profit and stop loss` (exact strings of §2.5); `renderCard window sentence unchanged`
- `replayCard throws for a cost card`
- `ruleKeyOf is unchanged for a window card` (literal key captured from today's code); `ruleKeyOf differs for the two legs of one plan`
- `card_eval with cost and note parses`; `new outcomes parse`

**`packages/core/src/exit-lots.test.ts`**
- `tAAPL lots, held, cost and avg match expected.json`; same for `tTSLA` and `tNVDA` (open lots field by field)
- `S-FIFO: part-used lot keeps floor cost`; `input order and duplicates don't change the result`
- `S-WD: a withdrawal removes lots FIFO with no proceeds`
- `S-WD: balance 3 gives 1 unknown-cost unit, status ok`; `balance 5 gives unknown_cost`; `balance 1 gives missing_units`
- `S-OVERSELL: units sold beyond the lots do nothing`; `balance 0 gives none`
- `addresses match case-insensitively`
- `usualSellPct tAAPL {25, 6}, tNVDA {25, 7}, tTSLA {25, 3}`
- `usualSellPct S-SHARE is the median 20, not the mean or the first`; `even count takes the mean of the middle two (30)`
- `a sell larger than the holding is left out`; `S-SHARE-WD counts the withdrawal in the running holding`; `no sells gives null`
- `fifoTake matches the old takeProfitPct loop` (habits.test.ts green)

**`packages/core/src/exit-move.test.ts`**
- `M6 gives median 2 over 6 windows`
- `own trades are left out, upper-case hashes too` (M6 with own steps not excluded would give 12.2)
- `M5 (5 windows) gives null`; `M0 (median 0) gives null, so exitLines gives the defaults`
- `exitLines measured 2 at 100 bps → X 2, Y 3, floor 1.8`; `measured 1 → X 1.8, Y 2`; `measured 40 → X 40, Y 50`
- `exitLines default at 100 bps → 4 and 6`; `default at 500 bps → 5.8 and 6`; `takeProfitFloorPct(null) = 1`

**`packages/core/src/exit-plan.test.ts`**
- `S-PLAN: lines, sale ETH, share 25 default, stop_loss first` (numbers of §8)
- `S-PLAN: a buy alone never triggers the take profit` (pool `{104.2, 100000}`: spot 0.001042 ≥ line 0.00104, quote/token 0.0010363 < line → `pastLine` false and `costCheck` fails)
- `pastLine stop loss with pool {93, 100000}, note says 7.5% below and 25% at once`
- `per-trade limit 0.25 → take profit asks, stop loss doesn't, note text`
- `slippage 50 bps caps the share to 20 with the note`; `slippage 30 bps drops both legs → no_legs too thin`
- `S-SMALL floor raise 37 and 41 with the note`; `S-DUST sells 100% with the dust note`; `S-TINY no_legs with both reasons`
- `S-DUST-THIN: dust over the slippage cap keeps the floor share with the dust-kept note`
- `formatEthPrice trims trailing zeros (0.26, 0.000042)`
- `banned (any case) → banned with its text`; `missing_units and unknown_cost texts`; `no holding → no_holding`; `pool 0 → no_price`
- `unknown-cost note and sells sized from the balance (25% of 1200 = 300)`
- `usual share note vs default share note`; `measured vs default basis note`; `legs param gives only the missing leg`
- `edits replace X, Y and share (shareFrom "edit")`
- `exitBoundIssues`: each bound with only a floor, no plan; every broken bound listed, in order; none for edits inside the bounds
- `exitEditIssues`: one case per message of §2.10, including `sellPct 30.5` and `below minSellPct`; `both legs below their
  minSellPct: one message each, stop loss first`
- `exitNoneText cost_pending`
- `real tAAPL plan: avg 7.55, share 25 from 6 sells, usual-share note exact` (pool with spot = the average cost: `tokenReserve 1`, `ethReserve 7.552116674738931`)

**`packages/core/src/exit-match.test.ts`**
- `cost card passes at the quote line and not 1% short` (take profit and stop loss)
- `EXIT_EPS: exactly at the line passes`
- `latched card never passes and says when it re-arms`; `the latched words use clearEth when given`
- `null or 0 quote → COST_NO_QUOTE`; `null avg → COST_UNKNOWN`
- `checkCard order: cost_change, cooldown, exposure`; `window cards unchanged`

**`apps/api/src/exit-boot.test.ts`**
- `importing routes/habits.ts and routes/cards.ts does not throw`
- `CardInputSchema refuses each TRIGGER_* case with its message`

### Stage 5 — worker (`apps/worker/src/exits.test.ts`, real DB, fake `ChainOps`)
- `take profit fires once per crossing; 3 more ticks above give 0 sells`
- `a take profit's own sale doesn't clear its latch (x·y=k pool)`: fires at line × (1 + impact), the pool moves by the sale
  (the next quote is under the line), 3 more ticks keep the latch with 0 sells; others push spot under `exit_clear_eth`: clear;
  back up past the line: 1 more sell
- `quote under the stored line, then above: 1 more sell`
- `the stored line, not a recomputed one, clears the latch` (an own re-buy lowers the cost; no clear)
- `a recovery inside the trade gap still clears; updated_at unchanged`
- `a latched take profit clears while a dip buy acts on the same token`
- `clear-first runs before token_busy: a stop loss sells and the latched take profit still clears`
- `clear-first runs before backing_off: a refused latched card clears on a recovery`
- `clear-first runs before waiting_approval: a latched card with a pending ask clears when the quote crosses back`
- `revert clears the latch`; `NOT_FOUND settle clears`; `expired ask clears`; `declined ask clears`; `UNKNOWN keeps`; `pending ask keeps`
- `orphan keeps the latch without a nonce check`; `orphan confirmed not sent clears, then the card may sell once`;
  `orphan with a pending agent transaction keeps`
- `only the newest intent may clear`
- `crash after send (LockLost before the decision): no second send next tick`
- `crash after send: past the orphan window and the cooldown, with the sale stored, 0 more sells`
- `latch writes don't move updated_at`
- `stop loss runs before take profit and before a dip-buy card on the same token`
- `dip-buy + stop loss on one falling series: 1 sell, 0 buys until q > stored line, then buys allowed` (outcome `stop_loss_hold`, exact note)
- `a sold-out stop loss clears on spot, not a one-token quote (AMM)`: a thin AMM pool (under 1 whole token deep) with a
  stop loss at `sellPct` 100: it sells the whole holding, pauses itself next tick (balance 0) and keeps the latch; others push
  spot above the stored line while a one-token quote stays far under it; the latch clears and the dip buy runs
- `an owner-paused latched stop loss holds no buys; a worker-paused one does`
- `dust is sold only when the whole balance fits the slippage cap (AMM)`: 3 ACME in a 400-ACME pool, the floor raise sells 79% (2.37), not 100%
- `balance < held: 0 intents, holding_mismatch, exact status_note; cleared when it no longer applies`
- `known cost under 50%: cost_unknown with its status_note`
- `remainder under F sells 100%`; `whole holding under F pauses with the note`; `balance 0 pauses with the note`; `pause keeps the latch`
- `a floor-raised stop loss that gaps 10% past its line sells the smallest share over F (50%), not a pause`
- `no quote → no_price`
- `TokenWithdrawn is stored as kind withdrawn with lower-case token`; `backfill sets withdrawn_scanned and deletes nothing`;
  `before backfill: cost_pending` (fake `ChainOps` without `readWithdrawn`: no RPC); `with ChainOps.readWithdrawn, the tick backfills once, then sells from the shrunk lots`;
  `a vault with no card is backfilled too`
- `card_eval carries cost and parses with AgentEventDetailSchemas`
- `a cost card runs end to end through runCard and reads no price_points window`
- `migration: old cards have exit null, exit_latched false`; `unique index refuses a second armed leg of the same kind`

### Stage 6 — api and chat
**`apps/api/src/exits.test.ts`** (fakes through `exitSources`)
- `another owner's session sees only its own plans`; `no vault → empty lists`
- `per-leg filtering: armed, pending_allow, owner-paused count; self-paused does not`
- `each none reason with its text`; `fail closed: balance < held → missing_units, no plan`
- `X/Y cache: second call within 10 min makes 0 syncMoves calls; at 10 min + 1 ms makes 1`; `a failed syncMoves is not cached`
- `withdrawals not scanned yet: cost_pending for every held token, never missing_units; arm and re-arm → 409 with that text`
- `GET /exits latency`: `cold < 6 s with 4 slow tokens (parallel)`, `warm < 1.5 s`; `a syncMoves over 5 s gives basis default`
- `both legs arm with the same share: 2 parts, 1 call, no 409`
- `one leg, then the other`
- `a present leg → 409`; `banned → 409`; `no holding → 404`
- `each edit bound → 400 with its message`; `edit for a leg not armed → 400`
- `pastLine → 409 without confirmSellNow, 201 with it`
- `MAX_ARMED_CARDS: 9 armed and 2 legs → 409`
- `dismiss, then a later buy brings the plan back`; `dismiss with no plan → 404`
- `dismiss: a none reason → 409 with its text; both legs on → 409 Nothing to dismiss`
- `edit: cost card keeps its sign; priceChangePct on a cost card → 400; costChangePct on a window card → 400; latch columns reset; exit unchanged`
- `edit bounds on a cost card come from exitBoundIssues, with no plan for the token`
- `an edit that moves an armed line past the quote needs confirmSellNow; a paused card does not`
- `costChangePct on POST /cards → 400 with its sentence; nothing saved`
- `re-arm with a second armed leg of the same kind → 409, not 500`; `re-arm clears status_note and the latch columns`;
  `re-arm past the line needs confirmSellNow`; `pausing an exit card needs no check and keeps its columns`;
  `pausing a fail-closed exit card clears its note, so its leg is not offered again`
- `confirm of a pending_allow leg that is now past its line needs confirmSellNow`
- `costChangePct on POST /cards with once: true → the same 400`
- `/habits/reject and replaceHabit leave an armed stop loss armed` (**regression guard only**, not a stage-6 gate item: the
  existing `isNotNull(cards.habit)` filters already make it pass once the stage-5 columns exist, §4.4)
- `FoundHabit.exit only for the owner, only on buy habits; a readExits throw gives null`
- `ruleKeyOf unchanged for window cards`
- `buildApp boots with exitRoutes`

**`apps/api/src/exit-sources.test.ts`** (`exit-moves.js` mocked)
- `the default syncMoves is defaultSyncMoves, not syncLogsCached`

**`apps/api/src/exit-moves.test.ts`** (fake `SyncMovesIo`, no chain)
- `keeps every log's hash, lower case, oldest first, with the block's time`
- `a log with no hash gives txHash null; a 0 reserve is left out`
- `a second read asks only for blocks after the cached ones`
- `defaultSyncMoves returns non-null hashes, so a recorded log set gives basis measured` (M6 shape as Sync logs: median 2, 6 windows)

**`apps/api/src/exit-chat.test.ts`**
- `show_exit_plan emits 1 exit_plan block and writes 0 rows`
- `show_exit_plan filters by symbol, case ignored`; `no plan → no block, note asks for one sentence from none`
- `system prompt holds the three new lines`
- `read_replay on an exit card returns replay null with its note, never throws`
- `read_cards gives a cost card costLinePct and trigger, and no window fields`

### Stage 7 — web (vitest + testing-library)
**`apps/web/components/exits/exit-plan-card.test.tsx`**
- `Arm both with pending_allow: 1 signCall, then 2 confirms`
- `arm one leg only`
- `confirm state for a pastLine leg sends confirmSellNow`
- `Dismiss line`; `armed line`; `error shows the api sentence`
- `notes in order; past-line note has data-testid past-line`
- `Change numbers checks bounds with the core messages and keeps edits` (only the changed field: `edits: { takeProfitPct: 10 }`)
- `a confirm 409 with pastLine shows its error and Sell now and arm resends the confirm with confirmSellNow, no second signature`

**`apps/web/components/dashboard/exits-section.test.tsx`**
- `When to sell section loads /exits, hidden with 0 plans, kept on a failed refetch`
- `exit card pencil opens EditTray mode exit and posts costChangePct`
- `an edit 409 with pastLine shows its error and Sell now and save posts the same body with confirmSellNow`
- `turning a paused exit card on: a 409 with pastLine shows Sell now and arm, which sends confirmSellNow`

**`apps/web/components/agent-console/exit-console.test.ts`** (new)
- `card_eval with cost: trigger, no trigger and latched sentences` (exact texts of §6, agent console)
- `stop_loss_hold shows the note, first letter upper-cased`; `new outcomes have labels`
- `costLines: newest per card, stop loss first, none without cost`; `costLineLabel text`

**`apps/web/app/(app)/chat/blocks/exit-plan-block.test.tsx`**
- `exit_plan payload renders ExitPlanCard per plan`; `blockNote text`

**`apps/web/components/exits/exit-habit-card.test.tsx`**
- `a buy habit with found.exit shows "…and sell it when…" and one exit plan`; `a sell habit or exit null shows none`

**`apps/web/components/exits/exit-wording.test.tsx`**
- `account bar wording`; `habits block sub`; `habits empty line` (the 3 exact strings of §6)
- `make-card tile and habits-place keep cost cards` (equality includes `costChangePct`)
