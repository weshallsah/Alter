# Gate log

Appended by `scripts/gate.ts` and `scripts/gate-run.ts`.

## 2026-12-04T21:32:46.157Z gate preflight: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200

## 2026-12-04T21:32:55.640Z gate b: PASS

- PASS [b] @alter/chain tests: Tests  26 passed (26)
- PASS [b] live history of 0.0.11733146: 13 trades, 83 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network

## 2026-12-04T21:33:00.373Z gate c: PASS

- PASS [c] @alter/core tests: Tests  89 passed (89)
- PASS [c] no habit from an empty history

## 2026-12-04T21:33:03.075Z gate d: PASS

- PASS [d] replay runs on the sample: fired 0, coincided 0, extra 0, missed 8
- PASS [d] report has no profit or loss field

## 2026-12-04T21:33:08.885Z gate e: PASS

- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists

## 2026-12-04T21:43:59.519Z gate c: PASS

- PASS [c] @alter/core tests: Tests  93 passed (93)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none

## 2026-12-04T21:44:02.251Z gate d: PASS

- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field

## 2026-12-04T22:12:36.764Z gate g: FAIL

- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay matched 16
- FAIL [g] sample job 2: the market-mover account shows 0 habits: 53 trades, 1 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 124 trades, 1 habit(s)

## 2026-12-04T22:14:21.725Z gate all: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200
- PASS [b] @alter/chain tests: Tests  26 passed (26)
- PASS [b] live history of 0.0.11733146: 53 trades, 156 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network
- PASS [c] @alter/core tests: Tests  96 passed (96)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none
- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field
- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists
- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay matched 16
- PASS [g] sample job 2: the market-mover account shows 0 habits: 53 trades, 0 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 124 trades, 0 habit(s)

## 2026-12-04T22:26:45.163Z gate all: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200
- PASS [b] @alter/chain tests: Tests  26 passed (26)
- PASS [b] live history of 0.0.11733146: 53 trades, 156 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network
- PASS [c] @alter/core tests: Tests  102 passed (102)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none
- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field
- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists
- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay fired 16, paired with 16 evidence buys, 0 extra, 4 missed
- PASS [g] sample job 2: the market-mover account shows 0 habits: 53 trades, 0 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 124 trades, 0 habit(s)

## 2026-12-04T22:38:21.887Z gate all: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200
- PASS [b] @alter/chain tests: Tests  26 passed (26)
- PASS [b] live history of 0.0.11733146: 63 trades, 169 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network
- PASS [c] @alter/core tests: Tests  102 passed (102)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none
- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field
- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists
- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay fired 16, paired with 16 evidence buys, 0 extra, 4 missed
- PASS [g] sample job 2: the market-mover account shows 0 habits: 63 trades, 0 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 125 trades, 0 habit(s)

## 2026-12-04T22:46:39.999Z gate all: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200
- PASS [b] @alter/chain tests: Tests  31 passed (31)
- PASS [b] live history of 0.0.11733146: 63 trades, 169 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network
- PASS [c] @alter/core tests: Tests  104 passed (104)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none
- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field
- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists
- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay fired 16, paired with 16 evidence buys, 0 extra, 4 missed
- PASS [g] sample job 2: the market-mover account shows 0 habits: 63 trades, 0 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 125 trades, 0 habit(s)

## 2026-12-04T22:59:22.673Z gate all: PASS

- PASS [preflight] Node 22.10 or newer: 22.21.1
- PASS [preflight] .env has the IDs the run needs
- PASS [preflight] mirror node reachable: HTTP 200
- PASS [b] @alter/chain tests: Tests  31 passed (31)
- PASS [b] live history of 0.0.11733146: 75 trades, 184 price points
- PASS [b] sample fallback loads and is labelled: SAMPLE DATA, not read from the network
- PASS [c] @alter/core tests: Tests  104 passed (104)
- PASS [c] 8 buys after a 0.6% drop give one habit: {"token":"0.0.1183558","medianDipPct":-0.6,"medianSize":2,"medianGapMin":3,"count":8,"periodDays":0.0146,"evidenceTxIds":8,"windowMin":1}
- PASS [c] 4 such buys (below the minimum of 5) give none
- PASS [c] 8 buys with no drop before them give none
- PASS [d] replay of a made-up habit: 8 fires, all 8 match the buys: fired 8, coincided 8, extra 0, missed 0
- PASS [d] a card that asks for a 5% drop never fires and misses all 8
- PASS [d] report has no profit or loss field
- PASS [e] @alter/worker tests: Tests  11 passed (11)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] cut code is gone (compile, feedback, proposals)
- PASS [e] migration for the habit columns exists
- PASS [g] @alter/api tests: Tests  14 passed (14)
- PASS [g] @alter/web tests: Tests  24 passed (24)
- PASS [g] web build
- PASS [g] sample job 1: the seeded owner account shows one habit, labelled seeded: 20 trades (20 seeded), 1 habit(s), 16 supporting buys, replay fired 16, paired with 16 evidence buys, 0 extra, 4 missed
- PASS [g] sample job 2: the market-mover account shows 0 habits: 75 trades, 0 habits
- PASS [g] sample job 3: a mainnet account is read, view only: 131 trades, 0 habit(s)

## 2026-12-05T12:57:07.632Z gate e: PASS

- PASS [e] @alter/worker tests: Tests  26 passed (26)
- PASS [e] HCS decision entry carries evidenceHash
- PASS [e] HCS entries without it stay valid
- PASS [e] suggestions come from a fixed rule (feedback.ts imports no LLM code)
- PASS [e] accepting a suggestion requires confirmed: true
- PASS [e] migration for the habit columns exists
