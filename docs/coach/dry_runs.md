# Coach — dry runs

## Build status (2026-12-12)
| Stage | Evidence |
|---|---|
| 4 diagnose | core 16/16 (the 3 sample jobs as fixtures; every proposed size checked against the worker's slippage measure) |
| 5 store + worker | worker 92/92; migration 0020 applied on the Docker stack |
| 6 api + chat | api 291/291 (coach routes 8, show_coach chat test) |
| 7 web | web 343/343 (Fix this in Suggestions, Apply / wallet-needed path) |

## Live run 1: the old worker build, before the stale-refusal fix
- Wrote two findings for the real tAAPL cards (`a7604155`, `8d4f9ea6`) from the 15:50 refusals.
- **Bug found live:** it said "over your 100% limit … pool too small". The owner had raised max slippage to 100% at 15:51:58
  (Charter v6), after those refusals. Fixed: a slippage refusal the current limit would allow is dropped (new test).

## Live run 2: the fixed build
- On its first pass the worker **cleared both findings**. Correct: under a 100% limit those buys are no longer refused.
- Ops issue found: `docker compose up --build` failed to recreate the one-off `migrate` container ("No such container"),
  which left the **worker and web down**. Fix: `docker compose rm -f migrate`, then `up -d`. Worth a line in run-demo.md.

## Live run 3: sample 1 end to end ✅
| UTC | What happened |
|---|---|
| 16:31 | Owner set max slippage back to 1% (Charter v7, signed in the wallet) |
| 16:32 | Market mover −3% tAAPL → both 0.01 ETH cards refused, 3230 bps vs 100 |
| 16:32 | Coach wrote 2 findings within seconds: "…47.4% of its pool, so each fills about 32.3% worse, over your 1% limit." / "Apply sets this card to 0.00013 ETH a trade" |
| 16:33 | Owner tapped Apply on both → cards 0.00013 ETH, sentences rewritten, findings `applied` |
| 16:38 | Market mover −3% tAAPL → card a7604155 **allowed, 92 bps, bought 0.00013 ETH tAAPL** (tx 0xaff1c687…0106, success); findings list empty |

**Gap found and fixed during the run:** the refusal back-off (5 min × 2^streak) still counted the refusals of the card's old
size, so after Apply the card would have sat out 20 minutes and ignored the next drop. Now only decisions since the card last
changed count (`decisions.created_at >= cards.updated_at`); worker 93/93 with a new test.

## Still to run
2. **Sample 2:** the tTSLA 0.01 card has never been refused (the 0.5% card on the same token fires first in a tick).
   It shows up only once it fires on its own and is refused.
3. **Sample 3 (daily cap):** fixture only (tests); no live daily-cap refusal exists.
4. Chat: "what am I doing wrong?" in the live chat with the real model, after run 1.
