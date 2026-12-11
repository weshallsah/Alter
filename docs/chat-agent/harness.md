# Stage map: the chat agent that does what the owner asks

Kind: agent runtime. Every later file traces to a row here. Results of each gate are appended to `docs/chat-agent/gate_log.md`.

| # | Stage | In | Out | Who works | Gate: evidence | Who judges | Deterministic? |
|---|---|---|---|---|---|---|---|
| 0 | Preflight | – | exit code | script (`doctor.sh`, then `pnpm -r test`, `pnpm -r typecheck`) | tests and types green on the branch before any change | script | yes |
| 1 | Brief | the ask | `brief.md` | lead | owner OK (done, autonomy reading pending) | owner | no |
| 2 | Capability map | routes in `apps/api/src/routes/*`, current `TOOLS` | `capabilities.md`: one row per owner ask → tool, block or "none yet" | worker | every route the web app calls has a row; owner reads the "none yet" rows | owner | partly (script lists routes) |
| 3 | Autonomy policy | brief, Charter rules | `policy.ts` (pure function: ask + state → `auto` / `tap` / `sign` / `refuse`) with table tests | worker | tests cover every tool kind; funds, Charter and pause are never `auto`; over limit, paused, or token not allowed is never `auto` | tests, then reviewer | yes |
| 4 | Tools | capability map, policy | new read tools (activity, events, status, wallet, suggestions), card edit and reject, ban token, slippage, approval decline by description, each with a zod input and a unit test | worker | each tool answered through the same routes the app calls, with the owner's cookie; tests green | tests, then reviewer | yes |
| 5 | Loop and plan | tools, policy | multi-step asks: ordered tool calls, step result fed to the next, stop on the first step needing the owner; prompt updated (no more "owner taps Confirm on every trade") | lead | scripted-LLM tests of the 3 sample jobs pass; step cap still enforced | tests, then reviewer | partly |
| 6 | Evals | brief samples, more asks | `evals/chat-agent/*.json`: 25 asks with expected tool calls, plus must-not cases (invented number, ref not given, profit talk, a link, auto-run over limit) | worker | runner scores the fake LLM replays; the real model run is capped at 30 calls | script | yes (fake), no (live) |
| 7 | Traces and replay | loop | each chat turn logs asks, tool calls, policy verdicts, refs; replay command reruns a trace | worker | a trace of sample job 2 replays to the same tool calls | script | yes |
| 8 | Dry runs | evals, e2e mock | `dry_runs.md`: the 3 sample jobs through the web e2e (`apps/web/e2e`) and live model | lead | every gate stopped where it should; tokens and wall-clock recorded | reviewers | no |
| 9 | Review | all | `review_log.md` | reviewer agents that wrote none of it | every dimension in `critique.md` 8+; the 3 worst fixed and re-scored | reviewers | no |
| 10 | Ship | all | docs updated, one commit per stage, pushed to `feat/charter-and-trade` | lead | owner reads the summary | owner | no |

## Rules that hold in every stage
- The model never decides a limit or a number; code does. `policy.ts` is the only thing that can say `auto`.
- Funds movement, Charter changes and vault pause or resume stay owner-signed: the agent has no key for them.
- Facts come from tool results and carry their ref. No profit or loss talk. No links. Testnet only.
- A tool that fails returns an honest error to the model; the model says "I have no record of that", never guesses.
- Tests use the fake LLM. The live model is used only in stage 8 and in capped eval runs.
- Windows Git Bash and PowerShell both work; no script assumes bash only.

## Open items for the owner
1. OK this stage map.
2. OK the autonomy reading in `brief.md` (only in-Charter trades and explicit card edits auto-run).
