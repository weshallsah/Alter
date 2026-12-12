# alter: validation

who outside the team has used alter, what they said, and what we changed because of it. every number here should come from the database or a form, not an estimate.

## market evidence: do real traders have habits?

before asking anyone to use alter, we checked that the habit it looks for exists in real trading.
`scripts/habit-study.ts` ran the app's own history reader and habit extraction, read only, over
the 31 most active SaucerSwap V1 traders on **mainnet** in the 30 days to 5 dec 2026 (callers
with more than 300 calls left out as likely bots). full method and limits: [habit-study.md](habit-study.md).

| | result |
|---|---|
| traders with 5+ swaps | 27 |
| **with at least one habit alter can arm** | **13 (48%)** |
| habits found | 33: 20 buy the dip, 13 sell the rise |
| typical habit | a buy after a 0.98% drop, about 143 HBAR a trade, 11 trades behind it |

so about half of active traders already repeat a pattern alter can run for them. it only sees V1
swaps, so the real share is likely higher.

re-run: `pnpm --filter @alter/scripts habit-study --wallets 50 --days 30 --max-calls 300`

## usage (testnet)

as of: _date_

| metric | count | how it was counted |
|---|---|---|
| wallets that logged in | _ | distinct owners in `owners` |
| wallets with at least one habit found | _ | |
| vaults deployed | _ | |
| cards armed | _ | |
| agent trades | _ | `decisions` with verdict allow and a tx id |
| asks approved / declined | _ / _ | |

## what testers said

| who (role, no names without permission) | what they said | what we changed |
|---|---|---|
| _ | _ | _ |

## feedback cycles run

1. _date, who was asked, how, what changed_
