# Exit plan — stage map (v2, after review)

Traces to [brief.md](brief.md). It rests on two runs:
- 4 read-only scouts (run `wf_19d87719-056`);
- 3 independent reviewers of v1 (run `wf_195f1ee6-f63`), who scored it 5, 6 and 5. Everything they found is fixed
  below; see "What the review changed".

The sample vault `0x1dcb27a8…` is the owner's only vault. It was never migrated (`previous_address` is empty) and
holds 48 buys and 15 sells in `vault_events`.

Every stage writes a file, every gate names its evidence, and nobody judges their own output.

## What the code has today, and what that decides

| Fact (file) | Decision |
|---|---|
| A card's only trigger is `priceChangePct` over `windowMin`, and both are required (`packages/core/src/schemas.ts:69-87`). In zod 4.6.7, `.partial()` throws on a refined object, and `apps/api/src/routes/habits.ts:47` builds `CardConditionsSchema.partial()` when it loads. | Add an optional **`costChangePct`** (signed, never 0) and make `priceChangePct` and `windowMin` optional on an **unrefined base object**. The rule that a card has **exactly one trigger** lives only in `CardSchema`/`CardInputSchema` (and a helper `cardTrigger(c)`). An api boot/import test is part of the stage-4 gate. Old cards don't change: there is no card hash, and `canonicalJson` drops undefined keys. |
| `priceChangePct` and `windowMin` are read as plain numbers in about 30 files, about 100 lines. Among them: `agent.ts:283,286,352` (`windowStart` would be an Invalid Date), `agent-events.ts:114` (`card_eval` trigger), `cards.ts:61-67` `sameRule`, `suggest.ts:88` `ruleKeyOf`, compile, chat, habits, replay, coach, Watch's `answer.ts`, about 12 web files and `scripts/smoke-run-lib.ts`. | The stage-3 contract **attaches the full grep** of both fields and gives the cost-card branch for each site. `sameRule` and `ruleKeyOf` include `costChangePct` and `exit.leg`, so arming both legs is never a 409 duplicate. `card_eval` gets a `cost` detail `{priceEth, avgCostEth, linePct, latched}`. |
| `runCard` reads a `windowMin` price window and applies a revoked-once-per-dip rule over it (`agent.ts:352-361`). | **A cost card reads no window.** It uses this tick's `pool.priceEth` and its sell quote, and is refused when either is ≤ 0 or not finite. The revoked rule uses the latch instead of the window. A worker test runs a cost card end to end through `runCard`. |
| The take-profit line against pool spot ignores the sell's fee and impact. In thin pools, the owner's own buy moves spot past a 1% line. | **Both lines compare the quote.** A leg passes when `quoteTokenToEth(sell units) ÷ units` is ≥ `avgCost × (1 + X)` for a take profit, or ≤ `avgCost × (1 − Y)` for a stop loss. That is net of the 0.3% fee and the sell's own impact. The floor for X is `fee + maxSlippageBps + 0.5%`. Test: a buy alone never triggers the take profit. |
| Average cost needs FIFO lots. These live inside the private `takeProfitPct` and `sellShares` (`packages/core/src/habits.ts:111-138,205-220`). The scan reads only Swapped, Sold and TokenAllowedSet (`packages/chain/src/event-store.ts:63`). `withdrawToken` emits `TokenWithdrawn`, which isn't scanned. Deposits (`depositToken`, used when moving to a v2 vault) are plain transfers. | Extract pure `openLots(events)` into `packages/core/src/exits.ts`; habits.ts uses it.<br>**Scan `TokenWithdrawn`**: it removes lots FIFO, with no proceeds.<br>**When on-chain balance > FIFO held** (deposits, moves from an old vault): the extra units are lots of **unknown cost**. The plan prices only the known lots and says so ("2,000 of your 12,000 tAAPL came in from outside trades"). It is refused only when the known lots are under 50% of the balance.<br>**When balance < FIFO held** (tokens left the vault some other way): fail closed, with the plain reason.<br>Sells always size from the real balance. |
| `usualSellPct`: there is no helper for all sells. The habits history mixes in wallet trades and keeps only the last 200 (`packages/chain/src/history.ts:95,101-128`). | `usualSellPct(events)` uses **this vault's Sold events only**, with all sells and a running holding. Cost basis and share **never** use the habits history. (tTSLA has 3 vault sells: 455,333, 341,500 and 260,869 raw units.) |
| A sell under `CARD_MIN_SIZE_ETH` (0.00005) is skipped as `too_small` (`agent.ts:395-398`). 25% of a 0.00013-ETH holding is 0.0000325 ETH, so repeated 25% sells never reach 0. | `exitPlan` makes each leg's `sellPct × held × line price` at least the floor: it raises the share up to 100%, or offers no leg and says why. The **worker sells 100% when what would be left is under the floor.** A leg whose sale is under the floor pauses itself with a reason, not only at held 0. |
| No card keeps state between ticks. A "sent" decision can be a revert, and `reconcileTrades` can later settle a tx as NOT_FOUND or failed (`agent.ts:449-494,648-692`). The sell is sent **before** the decision transaction. | New columns `cards.exit_latched boolean` and `cards.exit_line_eth double`.<br>**Pre-latch at the intent insert**, before sending, so a crash can't double-sell. The latch is **kept** on success, UNKNOWN or an ask, and **cleared** on a revert, a reconcile failure or NOT_FOUND, or an ask that is declined or expires.<br>The latch clears only when the **price** crosses back over `exit_line_eth`, the line **stored when it latched**. A line moved by the owner's own later buy never clears it.<br>Clearing runs **first, for every armed exit card, before any skip** (trade gap, backoff, token busy). Writing the latch never touches `updated_at` (the refusal backoff, `agent.ts:340`). |
| Cards on one token run deepest trigger first, at most one intent per token per tick (`agent.ts:903-1000`). A buy-the-dip card and a stop loss both match on a crash, and a re-buy lowers the cost. | **Exit cards run first on their token, the stop loss before the take profit.** **While a stop loss is latched, buy cards on that token are refused** with "your stop loss on tAAPL sold; buying is held until the price is back above your stop line". That ends the sell-then-buy-back churn. Worker test: a dip-buy card and a stop loss on one falling series → one sell, no re-buy until it recovers. |
| What an exit card sets for exposure and wait is undefined. For a sell, exposure passes only above `maxExposurePct` (`match.ts:58-66`). | Exit legs: `maxExposurePct = 0`, `minMinutesSinceLastTrade = CARD_MIN_WAIT_MIN` (5), `habit = null`, and `cards.exit = {leg}`. |
| The plan never checks the Charter. Sells are held to the per-trade limit on ETH out, slippage and the ban list (`evaluate.ts:20,38,56`). | `exitPlan` estimates each leg's ETH value and slippage. **Banned → no plan.** Over the per-trade limit → it says the sell will ask the owner (`per_trade_limit` asks). Slippage over the limit → the share is capped so it fits, and the plan says so. Arming refuses banned tokens. |
| Suggestions are one row per card. `ArmTray` assumes one card per request (`arm-tray.tsx:214-237`), and `pending_allow` confirms one card at a time. | Plans are **worked out on read** (`GET /exits`), not stored as suggestions. `POST /exits/:token/arm {legs, edits}` returns `{parts: [{card, calls}]}`, which maps one-to-one onto `ArmTray` parts, each with its own request. `ArmRequest.path` gains `/exits/${token}/arm`. `pending_allow` means one signature, then a confirm per card. |
| Pool price history is ≤ 3 days of Sync logs (`packages/chain/src/prices.ts`) or ≤ 26 h of recorded points. Most 4 h windows on a test pool have no swap. | `typicalMovePct` uses cached Sync logs (`syncLogsCached`) over **non-overlapping 4 h windows that hold at least one price change by someone other than this vault** (its own tx hashes left out). There must be at least 6 such windows; otherwise the defaults are X 4% and Y 6%, labelled as defaults. It is never labelled "measured" when the median is 0. Each token's X and Y are cached for 10 min. `GET /exits` budget: ≤ 1.5 s warm, ≤ 6 s cold. |
| "Dismiss until the next buy" compared by time: `vault_events` has no timestamps. | `exit_dismissals(owner, token, last_buy_block, last_buy_log_index)`. A plan shows again when a later buy exists, compared **by chain position**. |
| Arming one leg would hide the plan, so the other leg could never be reached. | Filtering is **per leg**: the plan shows the legs still missing. After a re-buy, a self-paused leg is offered again as a new leg, and the old paused card stays paused. |
| The brief also names the buys-only wording (`account-bar.tsx:42`, `habits-block.tsx:51`, `habits-place.tsx:475`). | That wording is changed in stage 7 and checked in its gate. |
| Watch is mid-build and edits `agent.ts`, `cards.ts`, `chat.ts`, the chat block union and `intent.ts`. Its follower moves the same pools. | Exit stages 5–7 build **after** Watch's change to each of those files lands, one after the other, never in parallel. Migrations are numbered when built. Stage-8 mover runs take `MOVER_LOCK` (or the follower is stopped). |

## A. How the exit plan runs (in the product)

```
 vault_events (Swapped, Sold, TokenWithdrawn) ─► openLots ─► known lots, unknown-cost units ─┐
 on-chain balance ──────────────────────────────► balance < held? fail closed ───────────────┤
 Sync logs (others' moves, ≤3 d, cached) ───────► typicalMovePct ─► X, Y ───────────────────┼─► exitPlan() ─► GET /exits ─► Suggestions · Habits · Chat
 this vault's sells ────────────────────────────► usualSellPct ─► share (floor-safe) ────────┤    (pure)          │
 Charter ───────────────────────────────────────► banned? per-trade? slippage cap ──────────┘                    └─► Arm legs (one tx, parts[])
 worker tick: clear latches first → exit cards first (stop loss, then take profit) → quote ÷ units vs cost line → Charter → sell → latch
```

| # | Step | Who works | Deterministic? |
|---|---|---|---|
| E1 | cost basis: `openLots(events)` → known lots, unknown-cost units, `avgCostEth` | core | **yes, pure** |
| E2 | check holdings against `balanceOf`: under → fail closed; over → unknown-cost lots | api, worker | yes |
| E3 | `typicalMovePct`, X and Y with floors (fee + slippage), `usualSellPct` from vault sells, floor-safe share | core | **yes, pure** |
| E4 | `exitPlan()` → legs, lines (ETH), share, `measured` or `default`, `pastLine?`, Charter notes, template sentence | core | **yes, pure** |
| E5 | `GET /exits` (per-leg, dismissals by chain position); Suggestions section; `FoundHabit.exit` beside a buy habit (own account only); chat `show_exit_plan(token?)` → `{kind: "exit_plan"}` | api, web | yes, template text |
| E6 | `POST /exits/:token/arm {legs, edits}` → `{parts}`, one transaction. Edits are bounded (X ≥ floor, Y ≥ 2, 1 ≤ share ≤ 100). A `pastLine` leg needs an explicit "sell now" | api | yes |
| E7 | worker: latch clear → order → quote line → Charter → sell (100% if the rest is under the floor) → latch; churn guard on buy cards; self-pause with a reason (`cards.status_note`) | worker | yes |
| E8 | edit (the cost branch keeps the sign; pct and share are bounded); dismiss | api, web | yes |

## B. How we build it (harness stages)

| # | Stage | In | Out (file) | Who works | Gate: who approves, on what | Who judges |
|---|---|---|---|---|---|---|
| 0 | preflight | — | exit code | `/d/project/code-harness/doctor.sh` + `npx playwright --version` | passes | script |
| 1 | intake | your goal | `docs/exits/brief.md` | lead | ✅ you OK'd it | you |
| 2 | stage map | brief, scouts, review | this file | lead | **you OK this map** | you |
| 3 | contract | map | `docs/exits/contract.md`: the schema split; the **attached grep** of `priceChangePct`/`windowMin` with the cost branch for each site; every type, rule and constant above; columns and migration; endpoints and the `parts` shape; chat tool and block; edit branch. **Plus all acceptance tests for stages 4–7, written now**, and fixtures: this vault's real events exported to JSON, with hand-worked average cost, held units and share for tAAPL, tTSLA and tNVDA | lead + test-writer agent | the tests run red against empty stubs only | reviewer agent (8+), not the writer |
| 4 | core | 3 | `packages/core/src/exits.ts`, schema split, `match.ts` (cost check, latch), `render.ts`, habits.ts using the shared helpers, replay skip | worker agent | stage-3 core tests green; existing core tests green; **api boot/import test** green; hand-worked numbers match | tests + **non-author review of FIFO, unknown-cost lots and latch logic** |
| 5 | worker | 4 (and Watch's agent.ts landed) | migration (`cards.exit`, `exit_latched`, `exit_line_eth`, `status_note`, `exit_dismissals`); `TokenWithdrawn` scan; cost read per tick; latch lifecycle; order; churn guard; floor and 100% rule | worker agent | stage-3 worker tests green: fires once per crossing; re-fires after crossing back; a recovery during a trade gap still clears; revert, NOT_FOUND and expired ask unlatch; a crash after send doesn't double-sell; dip + stop loss gives no churn; balance under held doesn't fire | tests |
| 6 | api + chat | 5 (and Watch's cards.ts, chat.ts landed) | `routes/exits.ts`; two-leg transaction; `sameRule`/`ruleKeyOf`; edit branch; pause filters skip exit cards; `FoundHabit.exit`; `show_exit_plan` + block; Charter notes; every listed call site | worker agent | stage-3 api tests green: another owner refused; both legs arm (same share, no 409); one leg then the other; banned refused; edits bounded; `pastLine` needs confirmation; dismiss, then a later buy brings it back; `GET /exits` within budget | tests + **non-author review of the route tests** |
| 7 | web | 6 | `ExitPlanCard` (Suggestions, Habits beside the buy habit, chat block), Arm both or one leg, Change numbers, Dismiss, past-line and Charter notes, `parts` through `ArmTray` incl. `pending_allow`, the "buys and sells" wording | worker agent | tests green, including arming both legs with `pending_allow`; screenshots of jobs 1–3 (`scripts/live-ui`) | you |
| 8 | dry runs | 4–7 | `docs/exits/dry_runs.md`, the evidence below | lead | each job shows its evidence | reviewers in 9 |
| 9 | critique | 8 | `docs/exits/review_log.md`: 1–10 on right numbers · does only what was armed · plain words · safe (fail closed, Charter, latch, no churn, no surprise sells) · simple code | Workflow: 5 reviewers, one per dimension, then an adversarial check of their findings; none of them built it | all 8+; fix the worst 3 and re-run | reviewer agents |
| 10 | ship | 9 | README section, commits on a branch | lead | **you OK the commit** | you |

Stages run in order: 3 → 4 → 5 → 6 → 7. Workers get the contract, the acceptance tests and the file paths, nothing else.

### Stage 8: what each sample job must show (live, Base Sepolia, mover under `MOVER_LOCK`)
For each sell, the log records the line, average cost and latch state every tick, plus the line before and after
the sale.

| Job | Setup | Evidence |
|---|---|---|
| 1. tAAPL: many buys, one sell | none | Plan average cost and held = the hand calculation; share from the tAAPL sell (raised for the floor if needed). The plan says whether X and Y are `measured` or `default`. Arm both: 2 cards (`parts`). The mover pushes tAAPL past X **plus the expected sell impact**: **exactly one** sell (tx hash, held before and after), latch on. 3 more ticks: no second sell. Mover down under the stored line, then up again: one more sell. A chat transcript of "when should I sell tAAPL?" showing the plan block. Change numbers on arm (X edited), then Dismiss, then one small tAAPL buy: the plan returns. |
| 2. tTSLA: 3 vault sells | none | Share = the median of the 3 sells' shares (hand-worked). The plan sits beside the tTSLA buy habit if one is found (screenshot). |
| 3. tNVDA: past the stop line, sold out, mismatch | the mover buys tNVDA, then pushes it down past Y; a small ERC-20 transfer of tNVDA **out** of the vault (balance < held) | Past the line: `pastLine: "stop_loss"` and the warning; arming asks for "sell now" first. Transfer out: plan gone, armed leg doesn't fire, plain reason. A sold-out stock: no plan, and an armed leg has paused itself with a `status_note`. |

## What the review changed (v1 → v2)
- **Schema**: the refine moves off the base object (the api would have crashed on boot), and the full call-site list covers `windowMin` too. `sameRule`/`ruleKeyOf` include the new fields, so "Arm both" no longer gets a 409. The cost-card branch in `runCard` reads no window.
- **Money**: lines use the sell **quote**, not spot. X's floor comes from the fee plus slippage. Unknown-cost lots for deposits, `TokenWithdrawn` scanned, fail closed only when tokens are missing. The share is made floor-safe, with 100% when the rest would be dust.
- **Latch**: pre-latched before sending; unlatched on a revert, reconcile failure or expired ask; cleared only by a price move across the stored line; cleared before any skip.
- **Churn and order**: exit cards first; buys held while a stop loss is latched.
- **Charter**: banned means no plan; per-trade means it asks; the share is capped for slippage.
- **Surfaces**: per-leg plans; dismissals by chain position; the `parts` shape through `ArmTray`; the wording fix.
- **Gates**: all acceptance tests written at stage 3, before building; non-author reviews at stages 4 and 6; evidence for chat, Dismiss, Change numbers, latch and mismatch; mover setup listed; build serialized with Watch.

## Dropped on purpose
- **Storing plans as suggestions**: they're worked out from holdings when read; only dismissals are stored.
- **Replay of cost cards**: v1 says so.
- **Real-stock history for X and Y**: Watch's `real_bars` can feed `typicalMovePct` later.
- **Model-written plans**: the numbers and the sentence come from code.
