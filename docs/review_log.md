# Review log

Two reviewers that wrote none of the code read it on 2026-12-05, before the gate run. They could run tests and read-only mirror calls, and could not edit. Scores are theirs, 1 to 10.

## Round 1 scores

| Reviewer | Dimension | Score |
|---|---|---|
| Habits, replay, API | Correctness | 6 |
| | Honesty of what the owner is shown | 5 |
| | Test quality | 6 |
| | Contract fidelity | 6 |
| Reader, on-chain scripts, gates | Reader correctness | 7 |
| | Safety of the on-chain scripts | 6 |
| | Gates as evidence | 4 |
| | Portability | 8 |

No path was found that signs on mainnet or logs a key.

## Findings and what was done

| # | Finding | Status |
|---|---|---|
| 1 | The LLM wording guard checked digits only: "made a solid profit", advice, number words and reused numbers passed | **Fixed.** Each number must now appear with the same unit as in the code-built sentence ("13 trades", "0.45%"), none added or dropped, and a word list rejects results, advice, predictions and spelled-out numbers. Tests added |
| 2 | `PATCH /cards/:id/status` could arm a rejected card, and leave two armed cards on one token | **Fixed.** A rejected card cannot be armed there; arming pauses any other armed card on the token |
| 3 | The gate run could print PASS with the token still banned, a card armed, or the price moved | **Fixed.** Cleanup failures now fail the run; the price is restored in a `finally`; the price is returned to its starting value at the end |
| 4 | Gate-run step 6 would fail falsely: it signed the schedule after restoring the price, and the schedule's minimum output is fixed at the dipped price | **Fixed.** The owner signs while the price is still down. The underlying limit is real and is now disclosed in the README |
| 5 | Gates C, D and G could not fail in a meaningful way | **Fixed.** C and D assert exact results on made-up histories (8 buys, 4 buys, no drop; a replay of 8 of 8; a card that never fires). G builds the web app and runs the three sample jobs through the API. Gate-run steps 1, 3 and 4 have real conditions |
| 6 | Arm took only the token, so the owner could arm a habit that had changed since they saw it; a positive trigger was accepted | **Fixed.** The dashboard sends the evidence hash and the API answers 409 if it differs; an edited trigger must be negative |
| 7 | Extraction threw on dust-sized buys; a trade passed twice counted twice | **Fixed**, with tests |
| 8 | A token's symbol (set by its creator) was shown and exempted from the number check as is | **Fixed.** Only a short plain symbol is shown; otherwise the token ID |
| 9 | The 60-second history cache could show "0 habits" right after seeding | **Fixed.** The Refresh button skips the cache |
| 10 | `PriceSeries.from` was wrong when the series was cut | **Fixed** |
| 11 | "Take profit" is a figure about results, against "no profit or loss figures" | **Kept, on purpose.** It is in the plan's `Habit` shape. It is a median of what the owner did, shown as "median sell above buy", labelled "shown only, not automated" |
| 12 | Two concurrent arm requests could both insert an armed card | **Open.** One owner, one local dashboard; not fixed |
| 13 | Reader limits: page cap without a note, one failed detail call fails the read, `ethCall` has no retry, no overall deadline | **Open.** The caps are listed in the README |
| 14 | Router allowances given by the market mover are never revoked; an abort after an ask leaves the schedule pending | **Open.** Testnet demo accounts |
| 15 | Replay only checks at recorded price points and does not simulate its own trades; the card is fitted to the history it is replayed on | **Open, disclosed** in the README and in the Habits panel |
| 16 | Arm and reject success paths, and the PATCH route, are not tested against a database | **Open.** They are exercised by the gate run against the real stack |

## Round 2

One reviewer that wrote none of the code, after the first gate run and the dashboard redesign. It re-checked the round 1 fixes, attacked the sentence guard with 30 re-wordings, compared the README and DEMO with the code, the logs and the live API, and looked at a screenshot of the dashboard.

| Dimension | Round 1 | Round 2 |
|---|---|---|
| Correctness | 6 | 6 |
| Honesty of what the owner is shown | 5 | 5 |
| Test quality | 6 | 6 |
| Contract fidelity | 6 | 7 |
| Reader correctness | 7 | 7 |
| Safety of the on-chain scripts | 6 | 7 |
| Gates as evidence | 4 | 5 |
| Portability | 8 | 8 |
| Dashboard UI/UX | – | 7 |

Round 1 fixes 2, 3, 4, 5, 6, 7, 9 and 10 were verified. Fixes 1 (guard) and 8 (symbol) were judged partial. The scores did not reach 8 because of the new findings below.

| # | Finding | Status |
|---|---|---|
| 17 | The replay paired fires with the wrong buys: all 4 no-drop buys showed as "matched" and 4 real dip buys as "missed"; 13 of 16 fires were paired with a buy made about 80 seconds before the fire. Only the counts agreed with the README and DEMO | **Fixed.** A fire is paired with the first real buy made at or after it, within the card's window; a buy before the fire never counts. Tests assert which transaction IDs match. Live: 16 fires, each paired with one of the 16 evidence buys; the 4 no-drop buys are unpaired |
| 18 | The README's replay numbers (16, 0 extra) disagreed with the gate-run log it cited (18, 2 extra), because code changed after the run | **Fixed.** `gate all` and the gate run were run again after the last code change; the README cites that run |
| 19 | The 80% window rule could pick a short window with too few buys and report no habit (4 of 5 buys on fast dips) | **Fixed.** The window must also have the minimum of 5 buys. Test added |
| 20 | Any own sell inside the window, even dust, voided a real dip buy | **Fixed.** The sell must be worth at least half the buy. Test added |
| 21 | An expired or deleted schedule stayed pending for ever and kept its card quiet | **Fixed.** The worker closes the ask and says why in the log entry |
| 22 | An approval could be logged with a guessed result (`SIGNED_NOT_YET_EXECUTED`, `EXECUTED`); a signed trade that reverted showed the "Owner approved" badge | **Fixed.** The worker waits for the real result before logging; a failed one shows "Signed, trade failed" |
| 23 | The guard's word list was easy to get round: 20 of 30 hostile re-wordings passed ("paid off nicely", "smart strategy", fell changed to rose, swapped lengths of time, full-width digits, a different token name) | **Fixed by turning the list round.** Only the words of the code-built sentence plus a short neutral list are allowed; ASCII only; the token must be named; lengths of time must keep their order. The README no longer claims the guard understands meaning |
| 24 | The token symbol was cleaned in one route only | **Fixed.** One function in `packages/core`, used by the habits route, the cards route and the worker |
| 25 | `evidenceHash` was optional on arm; "seeded" needed every evidence trade to be seeded | **Fixed.** The hash is required; one seeded trade is enough for the label |
| 26 | Gates accepted a replay with 5 (or 1) matches | **Fixed.** Sample job 1 and gate-run step 3 check the pairing by transaction ID |
| 27 | The gate run failed once while these fixes were tested: the mirror node answered 404 for a schedule made seconds earlier, and the price-return step read a stale price and tried to move the pool again (the transfer failed for lack of HBAR, so nothing moved) | **Fixed.** The script retries the schedule read and waits 10 seconds before reading the price. The failed run is kept in `docs/gate_run.md`; its unsigned schedule was withdrawn |
| 28 | Dashboard: several similar buttons; cards from the earlier build still listed; the page is long | **Open.** Old cards sit under a collapsed "Other cards" |

## Round 3

A third reviewer that wrote none of the code checked the round 2 fixes by attacking them (23 new re-wordings against the guard, probes of the own-sell rule and the replay pairing, the live API, the mirror node, a new screenshot).

| Dimension | Round 2 | Round 3 |
|---|---|---|
| Correctness | 6 | 6 |
| Honesty of what the owner is shown | 5 | 6 |
| Test quality | 6 | 6 |
| Contract fidelity | 7 | 7 |
| Reader correctness | 7 | 7 (not re-audited) |
| Safety of the on-chain scripts | 7 | 7 |
| Gates as evidence | 5 | 7 |
| Portability | 8 | 8 (not re-tested) |
| Dashboard UI/UX | 7 | 7 |

**The target of 8 in every dimension was not reached in a scored round.** The fixes below were made after the round 3 scores and have not been scored by a reviewer.

Verified in round 3: 17 (live pairing), 18, 19, 25, 26. Judged partial or not fixed: 20, 21, 23, 24.

| # | Finding | Status |
|---|---|---|
| 29 | The allowed-word guard still passed all 23 hostile re-wordings ("made about 0.5%", "after you bought SAUCE it fell", "SAUCE is a buy", numbers moved to another role) | **Fixed by removing free text.** The model may only pick one of three code-built sentences; its answer is kept only if it is exactly one of them. Tests include the reviewer's examples |
| 30 | "Expired" was never detected: the mirror node gives no expiry time for these schedules | **Fixed.** Expiry is taken as 30 minutes after creation (plus a minute) when no expiry time is given. The rule is a pure function with tests |
| 31 | Own-sell rule: two sells just under the size limit, or a sell for another token, got round it | **Fixed.** Sells in the window are added up; a sell for a token other than HBAR always counts. Test added. A sell just outside the window is still not seen (README) |
| 32 | The raw token symbol was still shown by the status route, the worker's status and the Charter sync text | **Fixed** |
| 33 | Four buttons competed on the habit card; the side-by-side table showed about 4 rows | **Fixed.** One main button per state (Arm this card; or Re-arm; "Arm the new draft" only when the history or the numbers changed). The table is taller |
| 34 | With a long window (hours) a fire can be matched with a later buy that had another cause; a buy a moment before the fire shows as one extra and one missed | **Open, disclosed** in the README |
| 35 | A signed approval whose result never appears on the mirror node stays unlogged; no worker test covers the schedule sync against a database | **Open** |
| 36 | The gate run was refused at step 6 on its next run: earlier runs had used the day's 10 HBAR cap. The refusal was correct | **Fixed in the script.** The run's Charter sizes the daily cap to what was already spent and restores the owner's Charter afterwards. The failed run is kept in the log |

After these fixes: chain 31, core 104, worker 11, api 14, web 24 tests pass; `gate all` passes; the gate run passes (last entry of `docs/gate_run.md`).
