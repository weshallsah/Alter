# habit study: mainnet

how many active SaucerSwap traders have a trading habit alter can find? this is the answer from
`scripts/habit-study.ts`, which runs the app's own history reader and habit extraction over
real mainnet wallets. read only: it signs nothing. totals only, no account ids.

run on 2026-12-05, trades from 2026-11-21 (14 days).

## result

| | count |
|---|---|
| active V1 router callers studied (top by calls, at least 5 calls) | 5 |
| histories read without error | 5 |
| with at least one direct V1 swap | 5 |
| with at least 5 swaps (enough for a habit) | 5 |
| **with at least one habit alter can arm** | **4** (80% of wallets that swapped, 80% of those with 5+ swaps) |
| habits found | 10 (5 buy the dip, 5 sell the rise) |

## what the habits look like

| | median |
|---|---|
| move before a buy habit's trades | -2.26% |
| move before a sell habit's trades | 1.38% |
| HBAR per trade | 1231.24 |
| trades behind each habit | 15 |
| minutes between the habit's trades | 33 |

window the move was measured over: 1 min: 1, 5 min: 3, 15 min: 2, 60 min: 2, 240 min: 2

most common tokens: DOVU (0.0.3716059): 4, gib (0.0.7893707): 2, HPEPE (0.0.10964396): 2, PACK (0.0.4794920): 1, USDC (0.0.456858): 1

## limits of this study

- only direct calls to SaucerSwap **V1** routers count, as in the app. swaps on V2, through
  aggregators or wallet contracts are not seen, so this undercounts both traders and habits.
- the sample is the most active V1 callers in the last 14 days, not all hedera users. bots
  and market makers are likely among them.
- busy pools' price series are cut to the most recent part, so older trades may lack prices and
  a habit that exists can be missed. a "habit" is a measured pattern, not a promise of profit.
