# Coach — stage map

Traces to [brief.md](brief.md). Every stage writes a file; every gate names its evidence; nobody judges their own output.

## A. How the coach runs (in the product)

```
refused decisions ─┐
cards, Charter ────┼─► diagnose()  ──► findings (DB) ──► Suggestions: "Fix this" + Apply
pool sizes ────────┘   pure, tested        │
                                           └──────────► Chat tool show_coach ──► model explains, Apply
```

| # | Step | In | Out | Who works | Deterministic? |
|---|---|---|---|---|---|
| R1 | collect | refused `decisions` (last 7 days), armed cards, Charter, pool ETH reserves | in memory | worker, on the 10-min suggestions cycle and right after a refusal | yes |
| R2 | diagnose | R1 | `Finding[]`: card, failed check, count, the numbers, the mistake, the fix as a card edit | `diagnose()` in `packages/core/src/coach.ts` | **yes, pure** |
| R3 | store | findings | `coach_findings` table (upsert by card + check; cleared when the cause is gone) | worker | yes |
| R4a | show in Suggestions | findings | "Fix this" entries: one sentence from a template + Apply / Dismiss | api + web | yes, no model call |
| R4b | explain in chat | findings | the model's answer, with an Apply button | chat model with a read-only tool `show_coach` | no (model) |
| R5 | apply | user taps Apply | card edited (size / delete); Charter changes go to the wallet-sign flow as today | api, user approves | yes |

**Change from the brief:** the Suggestions panel uses **template text, not a model call**. It's simpler, free, and
can't get a number wrong. The model is used only in chat, where the user asks follow-up questions. No new model cost per refresh.

Runtime limits: `diagnose()` is pure, with no I/O. The chat tool is read-only, and every edit goes through Apply, which the user taps.
Findings carry the numbers they were computed from (pool ETH, Charter limit), so each one is reproducible from its own row.

### Fix rules (inside `diagnose`)
| Failed check | Mistake (template) | Fix |
|---|---|---|
Exact rules and wording: [contract.md](contract.md) §2 (slippage → resize with the fee-aware `maxBuyEth`; daily cap → resize or
raise the cap, signed; banned → delete; not allowed → allow, signed; paused / revoked → say so). `per_trade_limit` is out: it asks, it doesn't refuse.
| (no refusals) | no finding | — |

## B. How we build it (harness stages)

| # | Stage | In | Out (file) | Who works | Gate: who approves, on what | Who judges |
|---|---|---|---|---|---|---|
| 0 | preflight | — | exit code | `doctor.sh` | passes | script |
| 1 | intake | your goal | `docs/coach/brief.md` | lead | ✅ you OK'd it | you |
| 2 | stage map | brief | this file | lead | **you OK this map** | you |
| 3 | contract | map | `docs/coach/contract.md`: `Finding` type, table, endpoints, chat tool schema, the 3 fixtures | lead | tests can be written from it alone | reviewer agent |
| 4 | diagnose | contract | `packages/core/src/coach.ts` + `coach.test.ts` (3 sample jobs as fixtures) | worker agent | tests green; the expected fixes match the brief | tests |
| 5 | store + worker | 4 | migration, `apps/worker/src/coach.ts` + test | worker agent | tests green; live DB shows findings for samples 1 and 2 | tests + DB query |
| 6 | api + chat tool | 5 | `routes/coach.ts` (list / apply / dismiss), `show_coach` tool + tests | worker agent | tests green; Apply is refused for another owner's card | tests |
| 7 | web | 6 | "Fix this" in Suggestions, Apply button in chat | worker agent | screenshots of samples 1 and 2 | you |
| 8 | dry runs | 4–7 | `docs/coach/dry_runs.md`: the 3 samples end to end on the Docker stack, with chat transcripts | lead | each sample shows the right fix, and Apply works | lead records, reviewer scores |
| 9 | critique | 8 | `docs/coach/review_log.md`: 1–10 scores on correct numbers · one clear action · plain words · no wrong advice · simple code | reviewer agent (not the builder) | all 8+; fix the worst 3 and re-run | reviewer agent |
| 10 | ship | 9 | README section, commit on a branch | lead | **you OK the commit** | you |

Steps 4→5→6→7 run in order, each building on the last. Workers get the contract and the paths, nothing else.

## Dropped on purpose
- **Backtests / P&L / trigger tuning**: v2 per the brief.
- **Model call per refresh**: not needed; see the change above.
- **Replay/trace infra**: the chat route already records model responses for tests, so we reuse that.
- **Workflow fan-out**: one reviewer is enough at this size.
