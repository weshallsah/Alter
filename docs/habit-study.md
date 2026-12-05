# habit study: mainnet

how many active SaucerSwap traders have a trading habit alter can find? this is the answer from
`scripts/habit-study.ts`, which runs the app's own history reader and habit extraction over
real mainnet wallets. read only: it signs nothing. totals only, no account ids.

run on 2026-12-05, trades from 2026-11-05 (30 days).

## result

| | count |
|---|---|
| active V1 router callers studied (top by calls, 5 to 300 calls) | 31 |
| histories read without error | 31 |
| with at least one direct V1 swap | 30 |
| with at least 5 swaps (enough for a habit) | 27 |
| **with at least one habit alter can arm** | **13** (43% of wallets that swapped, 48% of those with 5+ swaps) |
| habits found | 33 (20 buy the dip, 13 sell the rise) |

## what the habits look like

| | median |
|---|---|
| move before a buy habit's trades | -0.98% |
| move before a sell habit's trades | 1.38% |
| HBAR per trade | 142.81 |
| trades behind each habit | 11 |
| minutes between the habit's trades | 124 |

window the move was measured over: 1 min: 3, 5 min: 9, 15 min: 4, 60 min: 4, 240 min: 13

most common tokens: DOVU (0.0.3716059): 8, PACK (0.0.4794920): 5, USDC (0.0.456858): 4, HSUITE (0.0.786931): 4, gib (0.0.7893707): 4

## limits of this study

- only direct calls to SaucerSwap **V1** routers count, as in the app. swaps on V2, through
  aggregators or wallet contracts are not seen, so this undercounts both traders and habits.
- the sample is the most active V1 callers in the last 30 days, not all hedera users.
  callers with more than 300 calls were left out as likely bots; some bots may remain.
- busy pools' price series are cut to the most recent part, so older trades may lack prices and
  a habit that exists can be missed. a "habit" is a measured pattern, not a promise of profit.
