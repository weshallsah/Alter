# Contract: per-user vaults, browser-signed owner actions

Every package is built against this file and nothing else. A change here re-opens the plan gate.
Facts about today's code come from the backend map (file:line refs kept short).

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | **The api deploys each user's vault** with the operator (agent) key, passing the user's EVM address as `owner_` and the first limits as constructor args. The user signs nothing to get a vault. | AlterVault's constructor does not depend on `msg.sender`; `deployWallet` (`packages/chain/src/wallet.ts:120`) is reusable. A wallet-side deploy is FileCreate + FileAppend + ContractCreate: three or more signatures. |
| 2 | **Unit cost (measured 2026-12-05):** one vault deploy uses 1.11M gas; Hedera charges at least 80% of the gas limit, so the limit is the estimate + 20% (1.41M), costing 2.1 HBAR at 200 tinybar/gas, paid by the operator. An account create costs 1.12 HBAR. One `setTokenAllowed(token,true)` is about 1M gas, paid by the user. Per-trade swaps are paid by the agent. | Feasibility is unit costs. Mainnet would need a cap or the user paying; out of scope (testnet only). |
| 3 | **Owner EVM address** = mirror `GET /api/v1/accounts/{id}` → `evm_address` (ECDSA alias, or long-zero `0x0000…<num>` for ED25519). This must equal `msg.sender` of the user's native ContractExecute. Verified in task W0 with a real ED25519 HashPack account before anything else. | Many HashPack accounts are ED25519. |
| 4 | **Auth** = sign-in with the wallet: api issues a nonce; the wallet signs it (`hedera_signMessage`); the api verifies the signature against the account's public key from the mirror node and sets an httpOnly session cookie (HMAC, 7 days). | No auth exists today; every route must be scoped to an account. |
| 5 | **Owner actions are signed in the browser** through `@hashgraph/hedera-wallet-connect`'s `DAppSigner`: ContractExecute (`setLimits`, `setTokenAllowed`, `setPaused`, `deposit` payable, `withdraw`, `setAgent`) and `ScheduleSignTransaction`. The api never holds a user key. `OWNER_KEY`, `owner.ts`, `requireOwner`, `ownerKeyInBackend` are deleted. | Brief: the real owner signs. |
| 6 | **Prepare + confirm** for anything the api must know: the api returns the exact calls to sign; after signing, the browser posts the transaction IDs; the api re-reads chain state and saves only if the chain matches. | DB never drifts from chain. |
| 7 | One shared HCS topic and one shared agent; HCS messages gain `owner` and `vault`. | The topic's submit key is the agent's (`create-topic.ts`). |
| 8 | **Local e2e signer:** in `NODE_ENV=development` only, `NEXT_PUBLIC_DEV_SIGNER=1` swaps WalletConnect for a signer that holds a testnet key from `.env.local`, so Playwright can walk every flow. The production build fails if the flag is set. | Playwright cannot drive HashPack. |

## Database (`packages/db`, one new migration)

```
vaults            id pk, owner_account_id text unique not null, owner_evm text not null,
                  contract_id text not null, address text not null, deploy_tx text not null,
                  created_at timestamptz default now()
sessions          id pk (random 32 bytes, hex), account_id text not null, expires_at timestamptz
auth_nonces       nonce pk, account_id text, expires_at timestamptz, used_at timestamptz null
charters          + owner_account_id text not null; unique (owner_account_id, version) replaces unique(version)
cards             + owner_account_id text not null; up to 10 armed per owner, several may share a token (0013: one buy per token per move, see worker)
approvals         + owner_account_id text not null (denormalised for listing)
intents, decisions  scope through card (unchanged columns)
```
Existing rows are backfilled with the old `OWNER_ACCOUNT_ID`, and a `vaults` row is inserted for 0.0.11740560.

## HTTP surface (`apps/api`, port 3001; web proxies `/api/*` and now forwards the `cookie` header)

Errors stay `{error}` / 400 `{error:"validation_error",issues}`. "auth" = needs the session cookie, else 401.

| Method + path | Auth | Body / query | Response |
|---|---|---|---|
| POST `/auth/nonce` | – | `{accountId}` | `{nonce, message}` where message = `"Sign in to Alter\naccount: <id>\nnonce: <nonce>"`, 5 min expiry |
| POST `/auth/verify` | – | `{accountId, nonce, signatureMap}` (base64 from `hedera_signMessage`) | `{accountId, vault: Vault\|null}` + `Set-Cookie: alter_session` |
| POST `/auth/logout` | auth | – | `{ok:true}` |
| GET `/me` | auth | – | `{accountId, evmAddress, vault: Vault\|null}` |
| GET `/status` | auth | – | today's shape, scoped to the user's vault (`wallet` null when no vault); drops `owner`, `ownerKeyInBackend` |
| GET `/habits` | – | `account` (required), `network`, `refresh` | today's `HabitsResponse`; `isOwner` = account equals the session account |
| POST `/vault` | auth | `{perTradeLimit, dailyCap}` (HBAR) | 201 `{vault, deployTx, calls: Call[]}`; idempotent (returns the existing vault). `calls` = nothing yet |
| POST `/habits/arm` | auth + vault | `{token, evidenceHash, edit?}` | 201 `{card, calls: Call[]}`; `calls` holds `setTokenAllowed(token,true)` when the token is not yet allowed. The card is stored `pending_allow` until confirmed |
| POST `/habits/reject` | auth | `{token}` | 201 `{card}` |
| GET `/suggestions` | auth | – | `{suggestions, lastRunAt}`: rules the worker found in past prices (docs/app/suggestions.md), best first. Each has `sentence`, `evidence`, `evidenceSentence`, and `waiting: {cardId, calls}` when it was accepted but the token allow is not signed yet |
| POST `/suggestions/:id/accept` | auth + vault | – | 201 `{card, calls: Call[]}`, the same checks and answer as POST `/cards`; the suggestion is marked accepted with its card |
| POST `/suggestions/:id/dismiss` | auth | – | `{suggestion: {id, status: "dismissed"}}`; the rule is not offered again for 30 days |
| POST `/cards/:id/confirm` | auth | `{txIds: string[]}` | `{card}`; api checks `isTokenAllowed` on chain, then sets `armed` |
| PATCH `/cards/:id/status` | auth | `{status:"armed"\|"paused"}` | `{card}` |
| GET `/cards` | auth | – | `{cards}` for the user |
| GET `/charter` | auth | – | `{charter\|null}` for the user |
| POST `/charter/prepare` | auth + vault | `CharterInputSchema` | `{calls: Call[]}` (the diff `syncCharter` computes today) |
| POST `/charter` | auth + vault | `CharterInputSchema & {txIds}` | `{charter}`; saved only if `readWallet` + `isTokenAllowed` match the input |
| GET `/decisions` | auth | `limit` | user's decisions (today's shape) |
| GET `/approvals` | auth | `status` | user's approvals (today's shape, `scheduleId` always present for asks) |
| POST `/approvals/:id` | auth | `{approved, txId?, note?}` | `{approval}`; approve = browser already signed `ScheduleSign`, api records it, the worker reconciles from the mirror (`agent.ts:283`); reject = DB, the worker deletes the schedule |
| POST `/wallet/refresh` | auth | – | `{ok}`; clears the status cache after a browser-signed pause, deposit, withdraw or revoke |

```ts
type Vault = { contractId: string; address: `0x${string}`; ownerAccountId: string; ownerEvm: `0x${string}`; deployTx: string; url: string };
type Call  = { contractId: string; fn: "setLimits"|"setTokenAllowed"|"setPaused"|"deposit"|"withdraw"|"setAgent";
               args: (string|boolean)[]; gas: number; payableHbar?: string; label: string };   // label = plain words for the review tray
```
These types live in `packages/core/src/app.ts` (zod schemas + inferred types) and are imported by api and web.

### Added after the teammate merge (live in feat/app)
| Method + path | Auth | Body | Response |
|---|---|---|---|
| GET `/wallet` | auth + vault | – | on-chain vault view (owner, agent, balances, limits, used today, allowlist from TokenAllowedSet events, paused) |
| POST `/wallet/agent/revoke` | auth + vault | `{confirm:"revoke"}` | `{calls}` (setAgent 0) |
| POST `/wallet/agent` | auth + vault | `{agent, confirm:true}` | `{calls}` |
| POST `/wallet/agent/confirm` | auth + vault | `{agent, txIds}` | 409 until the chain matches |
| POST `/cards/compile` | auth | `{text}` | `CompileResult` (card + assumptions, or a question); needs `LLM_API_KEY` |
| POST `/cards` | auth + vault | `CardInput & {confirmed:true}` | `{card, calls}` like `/habits/arm` |

### Chat (task C1)
| POST `/chat` | auth | `{messages: {role, content}[]}` (client keeps history) | `text/event-stream`: `text` deltas, `tool` events (`card_preview` = CompileResult, `answer_sources` = [{kind, id, url}], `command` = {summary, calls: Call[]}), `done`, `error` |
- Server-side tools the model may call, all read-only and scoped to `req.account`: `read_cards`, `read_decisions(range, cardId?)`, `read_charter`, `read_vault`, `read_replay(cardId)`, `compile_card(text)`, `prepare_command(kind, params)` → `Call[]` (setPaused, setLimits, setTokenAllowed, withdraw, deposit, card pause/arm via existing routes). No tool writes, signs or arms; the browser does that through the existing routes after the user confirms.
- System prompt: answer only from tool results, cite each number, say when the data doesn't answer. Model from `LLM_MODEL`.

### Activity (task M1)
| GET `/activity` | auth | `range=1h\|24h\|7d` | `{heartbeat:{lastTickAt, ticks:[{at, ms, vaults, decisions, error?}]}, decisions:[{bucket, allow, ask, refuse}], spend:{today, cap, series}, prices:[{tokenId, symbol, points:[{at,price}], fires:[{at, verdict}]}], cards: CardMetrics[]}` |
| GET `/network` | – | `range` | `{vaults, armedCards, ticksPerMin, decisionsPerMin:{allow,ask,refuse}, agentBalanceHbar, hcsMessages, lastTickAt}` (aggregates only) |
- New table `worker_ticks` (id, at, duration_ms, vaults_read, decisions, error text null), written by the worker each tick, pruned after 7 days.

### Operations console (agent events)
Every step of every worker tick, for the Advanced view. Schemas and types: `packages/core/src/agent-events.ts` (`AgentEventSchema`, `AgentEventsResponseSchema`, `AgentSummarySchema`, `AgentEventDetailSchemas`).

| Method + path | Auth | Query | Response |
|---|---|---|---|
| GET `/agent/events` | auth | `since` (id), `before` (id), `limit` 1-500 (200), `kind` (one or comma list) | `{events: AgentEvent[], cursor}` newest first. With `since`: the next `limit` events after it, so polling with `cursor` never skips. `cursor` = largest id returned, else `since`, else null |
| GET `/agent/stream` | auth | `since` (id) or `Last-Event-ID` header; neither = from now | `text/event-stream`: `ready {cursor}`, then `agent_event` (SSE `id` = event id, data = `AgentEvent`) for each new visible event, polled every 1.5 s; `ping {at}` every 15 s; ends after 5 min so EventSource reconnects with `Last-Event-ID` (and the session is re-checked). At most 4 open per account per replica (429 past it) |
| GET `/agent/summary` | auth | `range=1h\|24h` (1h) | `AgentSummary`: ticks `{count, perMin, p50Ms, p95Ms, lastAt, skipped}`, mirrorReads `{count, failed, p95Ms}`, cardsEvaluated, triggers, decisions `{allow, ask, refuse}`, swaps `{sent, ok, failed, unknown}`, schedules `{created, deleted, failed}`, hcs `{writes, failures}`, feesHbar, errors `{mirror, hcs, swap, other}`, cards `[{id, tokenId, status, lastEvalAt, lastOutcome, lastTriggerAt, lastDecision{at, verdict, rule}, cooldownLeftMin}]` |
| POST `/trade/prepare` | auth | `{side, tokenId, amount}` (amount: decimal string; HBAR for a buy, tokens for a sell) | `{calls: Call[], quote, agent}`. `agent` = `{can: true}` when the agent may send it (vault not paused, agent key set, within the per-trade limit and today's cap, worker seen in the last 60 s), else `{can: false, reason}` and the owner signs `calls` (one `ownerSwap`/`ownerSell`) |
| POST `/trade/orders` | auth | same body | 201 `{order, quote}`: a `chat_orders` row the worker sends with the agent key on its next tick (memo `alter order <id>`). 409 when the agent may not send it (same reason), or one order is still open; 429 after 30 a day. The api signs nothing |
| GET `/trade/orders/:id` | auth | | `{order: {id, side, tokenId, tokenSymbol, amount, status, txId, error}}`; status `pending`, `sending`, `unknown`, `done`, `failed`. 404 for another owner's |

- Web: `apps/web/app/api/agent/stream/route.ts` streams `/agent/stream` through (the catch-all proxy buffers); `/agent/events` and `/agent/summary` go through the catch-all.
- Scope: the caller's rows (`scope:"owner"`) plus global rows (`scope:"global"`, owner null). Global rows carry no owner, vault, card or error message, only counts and categories. A global `price_read` is shown only for a token the caller has a card on.
- `AgentEvent` = `{id, at, tickId, scope, vault, cardId, kind, status: ok|skip|fail, ms, detail}`; `detail` by kind:

| kind | scope | detail |
|---|---|---|
| `tick_start` | global | `{}` |
| `tick_end` | global | `{vaultsRead, cardsEvaluated, triggers, decisions, durationMs, error: category\|null}`; status skip = lock taken, fail = tick threw |
| `lock` | global | `{acquired}`; skip = another worker holds it |
| `price_read` | global | `{tokenId, symbol, priceHbar, pool}` + ms; fail `{tokenId, category}` |
| `vault_read` | owner | `{vault, balanceHbar, tokens[{tokenId, balance}], paused, agentSet, spentTodayHbar, perTradeLimitHbar, dailyCapHbar}` + ms; fail `{vault, error, category}` |
| `card_eval` | owner | `{tokenId, outcome, trigger{changePct, thresholdPct, windowMin, pass}, cooldown{pass, minutesSince, waitMin}, exposure{pct, maxPct, pass}}`; outcome `trigger` (ok) or `no_trigger`, `waiting_approval`, `trade_gap`, `gas_capped`, `backing_off`, `revoked`, `no_price`, `no_vault`, `no_charter`, `charter_pending` (skip; the early ones carry no condition numbers) |
| `charter_check` | owner | `{name, pass, detail}`, one per check of the decision; status fail when it did not pass |
| `decision` | owner | `{verdict, rule, intentId, tokenId, amountHbar}` |
| `swap_sent` | owner | `{intentId, txId, txStatus, amountHbar, error?, category?}` + ms; ok = SUCCESS, skip = sent but UNKNOWN (reconcile settles it), fail = reverted or not sent |
| `schedule_created` / `schedule_deleted` | owner | `{intentId, scheduleId}` / `{scheduleId}` (+ `error, category` on fail) + ms |
| `hcs_write` | owner (global for an entry without owner) | `{type: decision\|charter\|card_update, event?, sequence}` + ms; fail `{sequence:null, category, error?}` |
| `reconcile` | owner | `{what, approvalId?, intentId?, scheduleId?, txId?, txStatus?}`; what = `ask_signed_result`, `ask_signed_gone`, `ask_approved_elsewhere`, `ask_closed`, `answer_logged`, `schedule_ran_after_reject`, `schedule_closed`, `trade_settled`, `orphan_recovered` |
| `hcs_retry` | owner | `{decisionId, sequence}`; fail when the write failed again or the entry cannot be encoded |
| `error` | owner, or global for a tick-level failure | `{category, where, message?}`; category from `errorCategory` (core); global errors have no message |

- Summary numbers: ticks = `tick_end` not skipped, per minute over the range or since the first tick in it; mirror reads = `price_read` + `vault_read`; fees = (HCS writes tried × 0.001) + (swaps with a txId × 0.06) + (schedules created + deleted × 0.06) HBAR, the worker's `AGENT_FEE_HBAR`; `lastDecision` and `cooldownLeftMin` come from `decisions` and `intents`, the rest from `agent_events`.
- New table `agent_events` (migration `0012_agent_events`): `id bigserial, at timestamptz, tick_id uuid, owner_account_id text null, vault text null, card_id uuid null, kind text, status text, ms int null, detail jsonb`; indexes `(owner_account_id, at desc)` and `(at desc)`. The worker collects a tick's events in memory and inserts them in one batch when the tick ends (a failed insert is logged, never fails the tick), and deletes rows older than 3 days at the start of a tick, at most once a minute.

## Browser signing (`apps/web/lib/wallet/`)

- `DAppConnector` from `@hashgraph/hedera-wallet-connect` with `LedgerId.TESTNET`, methods `hedera_signMessage`, `hedera_signAndExecuteTransaction`; metadata name "Alter", url `https://altrego.org`, icon the ɒ glyph.
- `signCall(call)`: builds `ContractExecuteTransaction` (contractId, gas, `setFunctionParameters(encodeFunctionData(walletAbi, fn, args))`, optional `setPayableAmount`), freezes with the signer, executes, waits for the receipt, returns the txId. Reverts are decoded through the api's mirror helper.
- `signSchedule(scheduleId)`: `ScheduleSignTransaction`.
- Env: `NEXT_PUBLIC_WC_PROJECT_ID` (from dashboard.reown.com), `NEXT_PUBLIC_HEDERA_NETWORK=testnet`.

## Worker (`apps/worker`)

- `SMART_WALLET_ADDRESS`, `OWNER_ACCOUNT_ID` become optional.
- `tick`: group armed cards by `owner_account_id`; for each vault: `readWallet(vault.address)`, that owner's latest charter, its own `AgentState`, then `runCard` with `{vault, ownerId}` passed into `act` and `createOwnerSwapSchedule`.
- Only vaults with armed cards are read (about 7 mirror calls each per tick).
- HCS decision and charter messages carry `owner` and `vault`.

## Env

| Var | Who | Change |
|---|---|---|
| `OWNER_ACCOUNT_ID`, `OWNER_KEY`, `SMART_WALLET_*` | api, worker | removed from runtime (scripts may keep them for the demo seed) |
| `AGENT_ACCOUNT_ID`, `AGENT_KEY` | worker, api (deploy) | the api now uses them to deploy vaults |
| `SESSION_SECRET` | api | new, 32+ random bytes |
| `NEXT_PUBLIC_WC_PROJECT_ID` | web | new |
| `NEXT_PUBLIC_DEV_SIGNER`, `DEV_SIGNER_ACCOUNT_ID`, `DEV_SIGNER_KEY` | web, dev only | new, never in production |

## Ports

Postgres 5432, api 3001, web 3000 (docker-compose, unchanged).
