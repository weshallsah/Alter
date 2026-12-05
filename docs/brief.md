# Brief: gated run of Phases B to G

Date: 2026-12-05. Source: the Phase B to G plan pasted by the owner, plus three intake answers.

## The job

Change Alter from "the owner teaches cards in plain language" to "Alter reads the owner's trade history,
finds habits, and proposes cards". Phases B to G of the plan, built in this repo through gates.

## Answers from intake

| Question | Answer |
|---|---|
| What is built | A gated run of Phases B to G in this repo (not a reusable skill pack, not a runtime only) |
| Who drives | The owner, in Claude Code on Windows 11 (Git Bash and PowerShell). Docker runs Postgres and Hardhat |
| Human approval | One stop before the first script that sends testnet transactions. Later testnet runs proceed without asking |
| Phase B gate | If live history or prices do not work, fall back to a labelled sample JSON through the same interfaces, say so, continue |
| Mainnet | Read-only (the history reader). No signer ever runs on mainnet |
| Cost | Claude Code subscription. Testnet HBAR only: owner 86, market mover 493 at the start |

## What good output looks like

The plan's Phase F gate, as one command-line run: read history, extract habits, replay, arm a card, the
market mover triggers a real swap, a larger move creates a scheduled transaction, a banned-token intent is
refused. Then the same flow in the dashboard.

## Sample jobs (the pipeline is proved on these three)

1. The owner's testnet account after `seed-history`: one clear buy-the-dip habit must be found, and its replay must coincide with most of the seeded buys.
2. An account with no habit: the market-mover account (large swaps in both directions, no pattern) and a fixture history. The result must be "0 habits found", not a forced one.
3. A real mainnet account with SaucerSwap swaps, read-only, through the "try any account ID" path. It must return trades and prices, or a clear message saying why not.

## Already built before this run (checked in the code, 2026-12-05)

- Phase E is mostly there: worker loop, `evaluate()`, `swap()` through the wallet, one HCS entry per decision. Missing: the habit's evidence hash.
- Phase F is there: the agent schedules `ownerSwap`, the owner signs, the fallback sends it with `OWNER_KEY`. `scripts/schedule-check.ts` already showed the wallet sees the owner as caller. Missing: the single gate run.
- Not built: B, C, D, the Habits dashboard.

## Cut (code to remove)

Plain-language card compiling (`apps/api/src/compile.ts`, the Teach panel), feedback suggestions
(`packages/core/src/feedback.ts`, the proposals routes, the worker's proposal steps). LLM arbitration
between cards was never built.

## Constraints

- No profit claims and no comparison against other strategies. Factual figures such as average buy price and value at current pool price are allowed and labelled as such.
- Habit extraction and replay are pure code in `packages/core`. The LLM may only word a sentence, from the habit's numbers.
- Seeded history is real testnet swaps and is labelled as seeded demo data wherever it is shown.
- The docker stack (api, worker, web) is running now. A live worker with an armed card would react to the seed script's price moves, so cards are paused or the worker is stopped before seeding.

## The pitch (added 2026-12-05, second /harness call)

"The agent learns how you trade from your own Hedera history." The same job as above, stated as five steps. Each maps to a phase:

| Step | What the owner sees | Phase | Added because of this framing |
|---|---|---|---|
| Learn | Their SaucerSwap history read from the mirror node; habits pulled out by code | B, C | – |
| Propose | A card per habit, in one sentence, with Arm / Edit / Reject | C, G | – |
| Prove | "What this card would have done" next to what they actually did | D, G | The side-by-side timeline in the Habits panel (counts alone were not enough) |
| Act | The swap runs through the wallet contract | E | Guardrails and the HCS log are described as plumbing in the README, below the pitch |
| Ask | An above-limit trade is a Hedera scheduled transaction that runs only when the owner signs | F | The worker reads the schedule's state from Hedera, so a signature made in any wallet is picked up. The database row is an index, not the queue |

## Final build brief (2026-12-05)

The owner gave a final brief that replaces the plan above where they differ. Deadline taken as 6 Dec 2026, 17:00 UTC. Work in phases, and at the end of each: run its checks, commit, stop, report with links.

| Phase | What | State when the brief arrived |
|---|---|---|
| A | `AlterVault.sol`, one real swap, one over-limit revert | Built as `AlterWallet`; renamed, redeployed and checked (STEP0_REPORT.md, section 9) |
| B | Seeded history, history reader, price series | Built and gated earlier |
| C | Habits, cards, replay, evaluate in `packages/core` | Built; the card shape and names are to be brought in line with the brief |
| D | Act, ask, log, and **no database**: cards, Charter versions and decisions live on HCS; the API rebuilds its memory from the topic on start | Act, ask and log are built on PostgreSQL. Removing the database is the main work left |
| E | Dashboard | Built; follows the API changes of D |
| F | README, AI_USAGE, DEMO | To be rewritten for "no database" |

New rules in this brief: a missed time box means the fallback, not more time; stop and report if blocked for more than 20 minutes; small commits.
