# Coach — review log

## Stage 3: contract review (independent reviewer agent), 2026-12-12
**Score 6/10.** Math confirmed (maxBuyEth matches a V2 swap with the 0.3% fee; 0.01 ETH in the tAAPL pool models to ~3271 bps vs.
3280 observed). Ten problems, all fixed in contract.md, coach.ts and coach.test.ts (15 tests green):

| # | Problem | Fix |
|---|---|---|
| 1 | Fee-allowance refusals are stored as `daily_cap` → coach would say "raise your cap" wrongly | worker leaves out rows with `GAS_CAP_EXPLANATION` |
| 2 | Orphan-recovery refusals have `failed_check = null` | scope says `failed_check is not null` |
| 3 | Revoked key is stored as `paused` | worker labels it `revoked`; own sentence |
| 4 | daily_cap mixed 7 days of refusals with today's spend; `round2` undefined | today-only (`dayStart`); round up to 2 sig figs; card over the whole cap is the finding |
| 5 | Chat convention: `show_*` emits blocks, answers cite `[[ref]]`; tool name differed between docs | `show_coach`, `ref: coach:<key>`, docs aligned |
| 6 | token not allowed → delete was wrong; an allow flow exists | new fix `allow_token` (signed) |
| 7 | resize could copy another armed card; sourceText rewrite unspecified; `:` in URL key | `sameRule` check → 409; regenerate with `renderCard`; key URL-encoded |
| 8 | 409 body shape undefined | `{ error, block }` with the existing blocks |
| 9 | Fixtures incomplete; brief's 0.0002 vs. 0.00013 | every input/output listed; brief notes the corrected figure |
| 10 | float-safe rounding, % format, pgEnum status, stale refusals | all specified; stale refusals dropped (`stillRefused`) |

## Stage 9: critique (same independent reviewer, 3 rounds), 2026-12-12
| Dimension | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| Correct numbers | 6 | 8 | 8 |
| One clear action | 5 | 7 | 8 |
| Plain words | 6 | 8 | 8 |
| No wrong advice | 4 | 7 | 8 |
| Simple code | 8 | 8 | 8 |

Round 1 fixes: daily-cap findings follow the current cap (never propose a lower cap); paused/revoked follow the live vault;
refusals before a card's last change are dropped; the worker's upsert keeps a racing Dismiss/Apply (`setWhere`); GET /coach
hides findings for gone cards; wallet fixes return `sign` and open the Charter editor; plainer wording (no "pool share").
Round 2 fixes: findings shown only while a card is armed (the worker keeps them current); the Charter editor opens with the
proposed value filled in; the row settles after signing; stale comments; paused says how to resume.
Round 3: case-insensitive allowed-stock check. Known limits, kept: "Applied" after signing is page-only until the worker's
next look (≤10 min); no findings while no card is armed; sells, unknown pools and revoked have no Apply.

Tests at the end: core 20, worker 93, api 294, web 343. "Nothing blocks shipping."

## v2 (seen live)
With max slippage at 50% the agent bought tTSLA 0.01 ETH at 47.56% slippage. Allowed trades are not coached in v1: add a
finding for allowed trades that filled badly, and for a slippage limit that is too loose.
