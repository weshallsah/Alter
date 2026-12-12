# Coach — brief

## The goal, in one line
The agent tells each user what they are doing wrong and the one change that fixes it, so they learn what to
improve to trade profitably.

## What it is
An **agent runtime inside Alter** (server-side, Claude API through the existing `apps/api/src/llm` provider).
Not a Claude Code skill.

## What it looks at (v1)
**Refusals and why.** Every refused decision already stores its failed check (`paused`, `token_banned`,
`token_allowlisted`, `slippage`, `daily_cap`, `per_trade_limit`) and the numbers behind it. The coach groups the
refusals by card and cause, and works out the fix:

| Failed check | What the user is doing wrong | The fix it proposes |
|---|---|---|
| slippage | card size is too big for the pool, so the buy moves the price against them | largest size that fits under the Charter's limit (e.g. 0.01 → 0.0002 ETH) |
| daily_cap | cards together spend more than the day allows, so later ones always fail | smaller sizes, or fewer cards on the same token |
| per_trade_limit | one card's size is over the per-trade limit | size = the limit |
| token_banned / not allowlisted | card on a token the Charter forbids: it can never trade | delete the card, or change the Charter (owner signs) |
| paused | agent paused: nothing trades | resume, if meant |

Trade P&L, trigger tuning and backtests come later (v2), not in v1.

## Simple by design
- **The diagnosis is code, not the model.** A deterministic function turns refusals into findings with exact
  numbers and an exact fix. Tested. The model never invents a number.
- **The model only explains.** It turns findings into two or three plain sentences, and answers follow-up
  questions in chat using the same findings.
- **The fix is one click.** Each finding carries a ready card edit; the user taps Apply. Anything on chain
  (Charter changes) the user signs in their wallet as today. The coach never changes anything itself.

## Where the user sees it
1. **Suggestions**: a "Fix this" entry next to the existing backtested suggestions, with Apply / Dismiss.
2. **Chat**: "what am I doing wrong?" (or any refusal question) → the coach answers from the findings, with the
   same Apply button.

## Sample jobs to prove it on (real, from this database)
1. **tAAPL, 0.01 ETH cards** (`a7604155`, `8d4f9ea6`): refused twice at 21:20 for 32.8% slippage against a 1%
   limit. Expected: "Your tAAPL buys are half the pool's size, so each would fill ~33% worse. Size them to
   0.00013 ETH" + Apply. (The contract computes this with the 0.3% pool fee; 0.0002 was a rough first figure.)
2. **tTSLA, two cards on one token** (`026dd3a0` at 0.01 ETH and `f11dc58c` at 0.0001 ETH): the small one traded
   at 16:02 and the big one can't. Expected: point at the difference and offer to shrink the big one.
3. **A daily-cap refusal** (seeded test fixture, none in the live DB yet): several cards together exceed the
   daily cap. Expected: name which cards eat the cap and propose sizes that fit.

## Assumptions (correct me)
- **Cost:** one small model call per refresh per user (when findings change), plus chat turns. Uses the
  configured `LLM_MODEL`. Findings are cached, so no refusals means no call.
- **Refresh:** on the worker's existing 10-minute suggestions cycle, and right after a new refusal.
- **Runs on:** the existing Docker stack (Linux containers), developed on Windows.
- **Human gates:** the user approves every fix (Apply). No auto-apply.
- **Judge:** unit tests for the diagnosis; a reviewer agent with a rubric scores the wording on the 3 sample
  jobs (clear, correct numbers, one action, no jargon).
