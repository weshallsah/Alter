# Watch — stage map (v2, after review)

Traces to [brief.md](brief.md). It rests on two runs:
- 5 read-only scouts (run `wf_7a16ad50-00b`);
- 3 independent reviewers of v1 (run `wf_e98554eb-d19`), who scored it 6, 5.5 and 5. Every problem they found is
  fixed below; see "What the review changed".

Every stage writes a file, every gate names its evidence, and nobody judges their own output.

## What the code has today, and what that decides

| Fact (file) | Decision |
|---|---|
| `price_points` keeps 26 h, only for stocks an armed card watches (`apps/worker/src/agent.ts:65,194-221`). Sync logs reach back 3 days at most. | Pattern match runs on **real-stock history**: Yahoo 5-min bars, 60 days, regular trading hours only, in a new table `real_bars`. |
| The worker has no LLM and no HTTP. The LLM provider is private to the api, has one model (`LLM_MODEL`, default `claude-opus-5-5`), and returns no `usage` (`apps/api/src/llm/*`). | Move `completeJson` to a new `packages/llm`, with signature `completeJson(schema, prompt, {model, maxTokens}) → {data, usage}`. `usage` is returned on error paths too. Chat streaming (`llm/chat.ts`) stays in the api. |
| Nothing tracks LLM spend. | New table `llm_spend`. Spend is written **before** the result is used. If `WATCH_MODEL` isn't in the price table, scoring refuses to run: it never falls back to Opus. `maxTokens` is 1,000. After 3 failed tries an item is marked `unscored`. The $0.50 a day limit stops scoring. |
| The worker loads the whole `.env.base`, so it holds `AGENT_KEY`, `MARKET_MOVER_KEY` and `DEPLOYER_KEY` (`docker-compose.yml:98-101`). The worker gets no `LLM_*` settings. | **Split the secrets.** The worker gets `AGENT_KEY`/`AGENT_ADDRESS` + `LLM_API_KEY` + `WATCH_MODEL` by name. The follower gets `MARKET_MOVER_KEY` only. A test reads the compose config and fails if any service holds a key it shouldn't. |
| The worker's stock list comes only from `TEST_STOCKS`, which is unset in compose (`apps/worker/src/config.ts:30-35`). Only the api mounts `docs/base` (`docker-compose.yml:79-81`). | Worker and follower mount `docs/base/deployed.json` read-only. `realTickerOf(symbol)` in core strips the leading `t` (the rule the api already uses in `routes/stocks.ts:52`). |
| `isUsMarketOpen` (NY time zone, NYSE holidays; early closes not modelled) lives in `packages/chain/src/reference-price.ts`, which the worker must not import. | Move the market-hours functions to `packages/core/src/market-hours.ts`. No hard-coded UTC times. |
| Chat orders take an exact amount (`chat_orders.amount`). Sell cards support `sellPct`. `sellUnits` lives in the worker (`apps/worker/src/intent.ts:40`). | Move `sellUnits` to core. The api turns a percent into an exact unit string **at `/trade/prepare`**, shows that string, and sends the same string to `/trade/orders`. |
| When the agent can't send a trade (per-trade limit, daily cap, paused, worker stale), `/trade/orders` returns 409, and the chat flow falls back to the owner signing `ownerSell`, which is outside the Charter caps (`apps/api/src/routes/trade.ts:61-68,117-131,167-171`). | **Watch answers use the agent path only**, so the brief's "every trade passes the Charter" holds. When the agent can't send a trade, Watch says why in plain words and offers the largest amount that fits, the way the coach does. There is no owner-sign fallback from Watch. |
| Activity doesn't list chat orders. `orders.ts` writes no decision (`apps/api/src/routes/activity.ts:12`). | `watch_alerts` links to the order or card it produced. Activity lists chat orders, with "from a Watch alert" where it applies. |
| Chat has no server history and can't post on its own. The only push is SSE `/agent/stream`. | Alerts live in `watch_alerts`. The web polls `/watch/alerts` every 15 s. Suggestions shows the alerts; the chat dock shows the block and an unread dot. |
| The Dockerfile lists every workspace manifest and dist by hand. `deploy/start.sh` knows only the roles api, worker and migrate. | Stages 5–7 add the Dockerfile lines, a `follower` role and its compose service. The gate is `docker compose build && up` with every service healthy. |
| The market mover is a one-shot CLI. `base-smoke-run.ts --execute` and `trade-fight.ts` (untracked) also trade the pools, and trade-fight pulls prices back toward their start. | The follower is **`market-mover.ts --follow`**, run as its own compose service (no new app). Every tool that uses the mover key takes **one Postgres advisory lock, `MOVER_LOCK`**: the follower, a manual market-mover run, base-smoke-run and trade-fight. The follower checks the lock every tick and **pauses** while someone else holds it. |
| The chat system prompt refuses to talk about market news (`apps/api/src/routes/chat.ts:89`). | The prompt changes: Alter can explain Watch alerts. Headlines are passed as quoted, untrusted data, never as instructions. |

## A. How Watch runs (in the product)

```
 Google News / Yahoo RSS ─┐
 Reddit JSON, HN Algolia ─┼─► W1 fetch+cluster ─► news_items ─► W2 score (Haiku, ≤$0.50/day) ─┐
                          │                                                                    ├─► W5 decide ─► watch_alerts ─► W6 show ─► W7 answer
 Yahoo chart (5-min RTH) ─┴─► W3 bars ─► real_bars ─► W4 match (pure) ─────────────────────────┘    (pure)      (per owner)  Suggestions   Do it / Something else / Ignore
                                                                                                                              + chat        → agent path only
 Yahoo chart (1-min) ─► F1 market-mover --follow (own service, MOVER_LOCK) ─► test pools track the real stock's level
```

| # | Step | In | Out | Who works | Deterministic? |
|---|---|---|---|---|---|
| W1 | fetch + cluster | Google News RSS, Yahoo RSS, Reddit JSON (r/stocks, r/wallstreetbets, the ticker's subreddit), HN Algolia, per real ticker | `news_items` (publisher, pubDate, title, url, `story_id`), kept 7 days | worker loop `watch`, every 5 min; parsers in `packages/core/src/watch-sources.ts` (pure, on text) | yes |
| W2 | score | unscored stories (one call per story cluster, not per feed) | `label` bad / neutral / good, `strength` 0–3, `reason` ≤ 20 words; one score per story, shared by every owner | Haiku via `packages/llm`, ≤ 20 stories per call | **no (model)**, schema-checked |
| W3 | real bars | Yahoo chart, 5-min, 60 days, RTH | `real_bars` (ticker, at, close, session date) | worker loop `watch` | yes |
| W4 | pattern match | last 4 h of trading time against the past | `{similar, fell, rose, baseFell, baseRose, lowerBound, horizon}` | `matchPattern()` in `packages/core/src/watch.ts` | **yes, pure** |
| W5 | decide | the last scored stories, W4, each owner's Charter, holdings, cards, market hours | `Alert \| null` + a trace of why (stored) | `decideAlert()` in core | **yes, pure** |
| W6 | store + show | W5 | `watch_alerts` (pending / acted / failed / ignored / expired; 1 h expiry; ≤ 1 per owner per stock per hour; links `chat_order_id` or `card_id`), `GET /watch/alerts`, Suggestions section, chat block, unread dot, read-only chat tool `show_watch` | worker, api, web | yes, template text |
| W7 | answer | Do it / Something else / Ignore | Every path ends with a **confirm tap showing the exact action**, then the agent path (`/trade/prepare` → `/trade/orders`) or a card confirm. `POST /watch/alerts/:id/answer` only *prepares*: it never writes `chat_orders` or `cards`. | api, web, owner | yes, except the chat fallback |
| F1 | follow real prices | Yahoo 1-min price (Chainlink NAV as fallback), pool reserves | target level = pool anchor × real ÷ real anchor (re-anchored at each open); a step toward the target, capped at 2% per tick | `market-mover.ts --follow`, compose service `follower`, every 60 s, market hours only, ETH and token floors, `MOVER_LOCK` checked each tick | yes |

### W4: the pattern match, made statistically honest
- **Shape**: cumulative % return over the last 4 h of *trading time* (48 five-minute RTH bars). **The overnight
  jump counts** (the owner decided this on 2026-12-13): a window that spans the close compares raw closes, so a gap
  down at the open is part of the move, as it is for the test pool when the follower catches up. No z-scoring, so a flat quiet window never looks like a crash. The current window must have moved at
  least 1.5% from its start, or there is no match at all.
- **Similar**: past windows within a **maximum distance**, so `similar` is a real count that can be small. Windows
  that overlap the current one, or have no complete 4 h of future, are excluded. Matches are thinned to **at
  least 4 h apart**, so one episode counts once.
- **Outcome**: the close **at** 4 trading hours later, compared with the close at the match. It is called fell or
  rose if the move is more than 1%.
- **Compare with the base rate**: `baseFell` / `baseRose` = how often the stock moved more than 1% in any 4 h window
  of the 60 days. The pattern counts only when the **Wilson 95% lower bound** of fell/similar (or rose/similar)
  beats the base rate by at least 15 points, with `similar ≥ 6`. How sure the alert is (low / medium / high) comes
  from that lower bound alone.
- **Backtest gate** (stage 4 → 6): replay all 60 days of `real_bars` through `matchPattern` + `decideAlert`, and
  report alerts per stock per day and the hit rate against the base rate. Random-walk data gives a pattern-only
  alert in less than 1 of 100 evaluations. A non-author reviewer signs off that alerts are rare (≤ 1 per day per
  stock on real data) before stage 8.

### W1 + W5: news, honestly counted
- **One story counts once.** A *source* means a publisher. All of Reddit is one source, and so is all of HN. Items whose
  normalized titles match closely within 6 h share a `story_id`. "Agreeing sources" means different
  publishers on different stories, or one story carried by different publishers. A syndicated copy doesn't add.
- **Recency uses pubDate**, not fetch time. Items older than 2 h are stored but never alert. That covers the first
  fetch and the return after downtime.
- **Bar for an alert from news alone**: ≥ 2 independent sources, strength ≥ 2, same direction, all within 2 h.
- **Both together**: news at strength ≥ 2 from 1 source **and** a pattern that passes in the same direction. The
  statistical bar is never lowered.
- **Quiet hours**: alerts go out only while the US market is open, because the test pool moves only then. News
  that arrives after the close is held. In the first 30 minutes after the open, stories since the close count as
  recent.
- **Budget**: each host is asked at most once per minute; the request budget per host goes in the contract. Reddit
  gets a descriptive user agent naming the app, with no personal details. A source that is blocked or failing is
  marked *degraded*, and Watch carries on with the rest.

### W5 + W7: the move, and doing exactly what the owner said
- **Words**: "likely to fall/rise", with how sure it is, the counts ("6 of 7 similar moments since October fell
  more than 1% in 4 h; usually 30%"), and up to 3 headlines. Never "will". When the cost limit was hit, the alert
  says the news wasn't read.
- **Alter's move**:
  - "likely to fall" while holding: sell 25%.
  - "likely to rise": the smaller of the owner's usual card size and `maxBuyEth` for the pool.
  - Otherwise: a warning with no move.
- **The owner's answer is final.** After "no" or Ignore, Watch says nothing more about that stock for the hour.
  - **A sell or buy now**: the exact amount is fixed at prepare and confirmed as shown.
  - **A conditional answer** ("sell 30% if it falls 3% in 1 h"): becomes a **one-shot card**, which pauses itself
    after its first fill, and the confirm screen says so. (New card flag `once`.)
  - **Free text the parser can't read**: goes to the chat model with a **restricted tool list**, `show_trade` and
    `show_make_card` only. It still ends with a confirm tap.
- **Failure is visible**:
  - If the trade fails after the tap (an order already open, the 2-minute stale drop, a Charter or vault
    refusal), the alert becomes `failed` with the reason in plain words, and Watch may speak again.
  - An answer to an expired alert is refused in plain words.
- **Shared pools**: follower moves fire every owner's armed cards, as any price move does. Opening gaps catch up
  at no more than 2% per tick, so cards see the move in steps.

## B. How we build it (harness stages)

| # | Stage | In | Out (file) | Who works | Gate: who approves, on what | Who judges |
|---|---|---|---|---|---|---|
| 0 | preflight | — | exit code | `/d/project/code-harness/doctor.sh` + `npx playwright --version` (stages 9–10 use `scripts/live-ui`) | passes | script |
| 1 | intake | your goal | `docs/watch/brief.md` | lead | ✅ you OK'd it | you |
| 2 | stage map | brief, scouts, review | this file | lead | **you OK this map** | you |
| 3 | contract | map | `docs/watch/contract.md` (tables; `matchPattern` / `decideAlert` / `parseAnswer` / `realTickerOf` types and rules; `completeJson` signature; request budget per host; env per service; endpoints; chat block and tool; follower limits) **+ acceptance tests and fixtures the workers must pass**: recorded feed samples, recorded real-bar segments (a real past TSLA drop, a real past AAPL dip that rebounded, a real quiet hour), a syndicated-story case | lead | the tests run red against empty stubs | reviewer agent (8+) |
| 4 | core (pure) | contract | `packages/core/src/watch.ts`, `answer.ts`, `watch-sources.ts`, `market-hours.ts`, `sellUnits` moved + tests | worker agent (worktree) | stage 3 acceptance tests green; **backtest report** (alerts/day/stock, hit rate vs base rate) | tests + **non-author reviewer signs the backtest** |
| 5 | llm | contract | `packages/llm` (`completeJson` with model and usage; api callers updated, api tests green), Haiku scorer with spend limit; Dockerfile lines | worker agent (worktree) | tests green, including "a provider that always throws still adds spend, and the loop stops at $0.50" and "unknown model refuses" | tests |
| 6 | store + worker | 4, 5 | migration (`news_items`, `real_bars`, `watch_alerts`, `llm_spend`, card `once`), `apps/worker/src/watch.ts` + tests, compose: secrets split + deployed.json mount + worker env | worker agent | tests green; **compose key test** green; live DB holds scored stories and 60 days of bars for TSLA, AAPL and NVDA; each source answers live or is recorded as degraded | tests + DB query |
| 7 | follower | 4 (sources, market hours) | `market-mover.ts --follow`, `MOVER_LOCK` in market-mover, base-smoke-run and trade-fight, `follower` role in `start.sh`, compose service + tests (target level, opening-gap catch-up, cap, floors, lock pause) | worker agent | tests green; `--follow --dry-run` prints its steps; **one real capped step**, in market hours or via `--force-one-step` (exactly one tx) | tests + a tx you can see |
| 8 | api + chat | 6 | `routes/watch.ts` (list / answer / ignore), percent-to-units at prepare, agent-path-only answers with plain refusals and the largest size that fits, Activity lists chat orders, `show_watch`, restricted fallback tools, prompt change + tests | worker agent | tests green: another owner's alert is refused; **`/answer` writes 0 rows to `chat_orders`/`cards` for every kind**; the confirmed amount equals the prepared amount byte for byte; an answer over the cap is refused with the size that fits; open-order and 2-minute stale cases give `failed` | tests + **non-author reviewer of the consent paths** |
| 9 | web | 8 | `WatchList` (Suggestions + chat block, built like `CoachList`), dock polling + unread dot, Something-else field | worker agent | tests green; screenshots of jobs 1 and 2 (`scripts/live-ui`) | you |
| 10 | dry runs | 4–9 | `docs/watch/dry_runs.md` with the evidence below | lead | every job shows its evidence | reviewers score in 11 |
| 11 | critique | 10 | `docs/watch/review_log.md`: 1–10 on 6 dimensions (honest wording · right numbers · does exactly what the owner said · quiet when nothing happens · safety: keys, caps, cost, consent · simple code) | Workflow: **6 reviewers**, one per dimension, then an adversarial check of their findings; none of them built it | all 8+; fix the worst 3 and re-run | reviewer agents |
| 12 | ship | 11 | README section, commits on a branch | lead | **you OK the commit** | you |

Order of work:
- Stage 3 runs first.
- Stages 4 and 5 then run in parallel, in their own worktrees.
- Stage 6 needs 4 and 5. Stage 7 needs 4 and runs alongside 6.
- Stage 8 follows 6, and 9 follows 8.

Workers get the contract, the acceptance tests and the file paths, nothing else.

### Stage 10: what each sample job injects and must show
Fixtures are real recorded data, marked `source=fixture`, and refused unless `WATCH_FIXTURES=1`. The alert itself
says when it was built from fixtures.

| Job | Injected | Evidence that it passed |
|---|---|---|
| 1. Bad TSLA news + falling pattern → owner says "sell 50%" | 2 real recorded bad TSLA stories from 2 publishers, plus the recorded TSLA-drop bar segment | a `watch_alerts` row (pending → acted); the alert text; the prepare amount = 50% of the holding before; a `chat_orders` row + tx hash, status success; holdings before and after; the Activity entry "from a Watch alert" |
| 2. A real AAPL pattern alert → owner says "no, wait" | a recorded AAPL segment cut at **one of the real moments in the last 60 days where the pattern bar passed** (backtest: 5 such moments for AAPL). The owner decided this on 2026-12-13, because the dip-rebound segment honestly gives no alert (18 similar moments, 1 rose) | a `watch_alerts` row (pending → ignored); **0** `chat_orders` and **0** `cards` rows created after the alert; no further AAPL alert that hour |
| 3. Quiet hour | the recorded quiet-hour bars + routine headlines | **0** `watch_alerts` rows; the W5 trace shows why (pattern under the bar, no 2 sources) |

Plus: the follower's tracking error, pool against real, over one market session (or over the replay, dry). The
live job 1 runs in US market hours: Mon–Fri, 09:30–16:00 New York time.

## What the review changed (v1 → v2)
- **Keys**: split them per service, with a test, because the worker already held the mover key. Docker build,
  `start.sh` role and worker env are now outputs.
- **Pattern**:
  - a maximum distance, thinned matches and no look-ahead;
  - cumulative returns, not z-scores;
  - comparison with the base rate via the Wilson bound;
  - a backtest gate signed by a non-author.
- **News**: story clustering, publisher as the source, recency by pubDate, quiet hours, a degraded source doesn't
  fail the build.
- **Consent and Charter**:
  - agent path only, so the daily cap can't be skipped;
  - prepare-time units confirmed byte for byte;
  - `/answer` never writes an order;
  - restricted fallback tools, headlines treated as untrusted;
  - one-shot cards;
  - `failed` and `expired` handled.
- **Follower**: `market-mover --follow` (no new app); target level instead of per-tick % (no drift); one
  `MOVER_LOCK` shared with smoke-run and trade-fight; weekend `--force-one-step`; replay is dry.
- **Dry runs**: injected fixtures for all 3 jobs, with DB evidence for each; Activity shows chat orders.
- **Judging**: acceptance tests written at the contract stage, before the workers build; non-author reviewers at
  stages 4 and 8; 6 reviewers for 6 dimensions.

## Dropped on purpose
- **X**: costs $0.005 per post read; not in v1.
- **Pushing into chat while the page is closed**: there's no server chat history; the dock polls.
- **Model-written alerts**: the sentence is a template from W5's numbers.
- **The owner-sign fallback from Watch**: it would skip the Charter caps. The owner can still trade by hand
  elsewhere.
- **A separate `apps/follower` and a `watch-sources` package**: a market-mover mode and a core module are enough.
