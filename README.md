# Alter

**Alter learns how you trade, then trades like you, inside rules you sign.**

Every trading agent asks you to write rules. Alter reads your real SaucerSwap history on Hedera, finds the habits you actually act on, and turns each one into a card you arm, edit or reject. Before a card goes live, Alter replays it against your own past and shows what it would have done next to what you did. Built for the ETHGlobal Agentic Markets hackathon (Hedera track).

> **Testnet only.** This is a hackathon project. It is not financial advice, it holds no real funds, and nothing in it signs on mainnet. Mainnet is read-only: you can look at any account's history there, nothing more.

Alter is **self-hosted and single-user**: one owner runs the whole stack on their own machine. The owner's and the agent's keys live only in that owner's environment (`.env`), never on a shared server.

## How it works

| Step | What happens | Where |
|---|---|---|
| **Learn** | Alter reads an account's SaucerSwap swaps (SaucerSwap V1 is a Uniswap V2 fork on Hedera) and the pool's price history from the Hedera mirror node (free, no key). Code, not a model, pulls out habits: which token you buy after a drop, how deep the drop usually is, your usual size, how often, and how far above your buy you usually sell. | `packages/chain/src/history.ts`, `prices.ts`, `packages/core/src/habits.ts` |
| **Propose** | Each habit becomes a draft card with its evidence trades linked to HashScan: "In 16 trades over 28 minutes you bought SAUCE after it fell about 0.5% within 1 minute, usually with 1 HBAR, about every 1.5 minutes.". You arm it, edit its numbers, or reject it. | `apps/api/src/routes/habits.ts`, the Habits panel |
| **Prove** | Before you arm, the card is replayed over the same period with the same matching code the live agent uses. You see when it would have fired, side by side with your real trades: matched, extra, missed. Counts only, no profit or loss figures. | `packages/core/src/replay.ts` |
| **Act** | The agent watches the pool every 5 seconds. When an armed card matches, it swaps through its smart wallet, which enforces your limits on-chain. | `apps/worker`, `contracts/AlterVault.sol` |
| **Ask** | A trade above your per-trade limit becomes a Hedera scheduled transaction that runs only when you sign it, in the dashboard or in any Hedera wallet. | `packages/chain/src/schedule.ts` |

A second way to make a card: describe the rule in plain text in the Teach panel. A model fills in the card's fields and asks a question when a required one is missing; you read the card and every assumption, and only your confirmation arms it (see below).

**Suggestions.** When you reject a card's asks twice and its size is above your per-trade limit, the agent suggests lowering the size to the limit (a fixed rule in `packages/core/src/feedback.ts`, not a model). A suggestion is only a proposal: the Suggestions panel shows the card before and after, and the card changes only when you accept and confirm the changed card. Declining changes nothing. An accepted change is written to HCS as a `card_update` diff.

**Ask the agent (chat).** Ask about trades, cards, your limits and metrics. The API passes the recent decisions, the cards, the current Charter and the metrics to the model as data, and checks the answer in code (`apps/api/src/chat.ts`): a citation counts only if it names a record that was sent, an answer with none becomes "There is no record of that", and a request to change limits, a card or the Charter gets a fixed reply saying chat cannot do that. Asking for a card puts your words in Teach, where you build and confirm it as usual. The chat route has no write path.

**Notifications.** The dashboard shows a toast and a count on the Notifications button for a new approval request, a new suggestion and a refusal. Browser notifications are off until you turn them on in that list; the browser asks for permission only then.

Every decision, including every refusal, is written to a Hedera Consensus Service (HCS) topic together with the hash of the evidence the card was built from.

### What a habit is, exactly

- A **buy** is a swap of HBAR for a token. Its **dip** is the pool's price change over a window just before the buy.
- The window is the shortest of 1, 5, 15, 60 or 240 minutes that explains at least 5 buys and at least 80% as many as the best of them, where a buy counts if it follows a drop of at least 0.2%.
- A habit needs **at least 5** such buys of one token. Fewer gives "0 habits found", not a forced one.
- A buy that follows the account's own sell of that token inside the window does not count: a drop you made yourself is not a dip you reacted to. (Sells for HBAR that together are worth less than half the buy are ignored. The rule looks only inside the window, so a sell just before it is not seen.)
- The draft card triggers at 0.8 x the median dip, buys the median size, and waits half the median gap between trades. Every number can be edited before arming.
- "Take profit" (how far above your buy you usually sold) is shown when there are at least 3 matched sells. It is **not automated**: the wallet contract gives the agent no way to sell.

### What the replay does and does not show

The card is fitted to the same history it is replayed on, so a high match says the card is consistent with what you did. It does not predict anything. The replay runs from one window before your first buy of the token to two minutes after your last, checks the card at every recorded pool price, assumes the wallet held none of the token, and simulates no trades. A fire is "matched" when you made a real buy at or after it, within the card's window; each buy is matched once, and a buy made before the fire never counts. Two limits follow: with a long window (hours) a fire can be matched with a later buy that had another cause, and a buy made a moment before the fire shows as one extra and one missed.

### Where the LLM is, and is not

Habits, the replay and every trading decision are plain code: `matchCard()` and `evaluate()` are the only path to a trade. An LLM is used in two optional places.

**Chat-taught cards.** The owner's text is compiled to a card, nothing more. The model may only fill the fields of a card (token, price move, window, size, wait, exposure stop), each with the exact words of the owner's text it read it from. Code checks every quote against the text; a value without one counts as not stated, and a missing required field (token, move, window, HBAR size) becomes a question to the owner, never a guess. Defaults for the optional fields are listed as assumptions. The owner sees the card and the assumptions and must confirm before it is armed. The text itself never reaches the agent or the executor: the worker only ever sees the confirmed card. See `apps/api/src/compile.ts`.

**Habit wording.** Choosing which of three code-built sentences describing a habit reads best. The model writes nothing that is shown. Its answer is kept only if it is exactly one of those three sentences (`sentenceUsesOnlyHabitNumbers` in `packages/core`); otherwise the first is shown. Free re-wording by the model was tried and removed: two reviews showed that no word filter could stop a re-worded sentence from claiming a result or giving advice. Without `LLM_API_KEY` the first sentence is always shown.

## The agent's smart wallet

`AlterVault` is the agent's smart wallet: a contract owned by the user that holds the funds the agent trades with. The agent holds a scoped key: its account may call one function, `swap()`, which buys an allowlisted token with HBAR inside the per-trade limit and the daily cap, and only while the wallet is not paused. The owner can change every limit, withdraw at any time, and revoke the agent's key (`setAgent(0)`) or hand it to another account, all from the dashboard's "Agent smart wallet" panel, which reads every value from the chain.

The vault limits how much the agent can spend, and so how much it can lose. It does not judge whether a trade is a good one: a trade inside the limits goes through.

## The limits the agent runs inside

| Situation | Verdict | What happens |
|---|---|---|
| Inside every Charter limit | **allow** | The agent trades on its own through the wallet contract. |
| Above the per-trade limit, everything else fine | **ask** | The agent schedules the trade on Hedera. It runs only if the owner signs. |
| Against the Charter: paused, banned token, token not on the allowed list, slippage too high, daily cap used up | **refuse** | Nothing is traded. The decision names the rule that was broken. |

The Charter is the owner's limits: allowed tokens, banned tokens, a per-trade limit, a daily cap, a maximum slippage.

## Live on Hedera testnet

| What | ID | Link |
|---|---|---|
| Agent smart wallet (`AlterVault`) | 0.0.11740560 | https://hashscan.io/testnet/contract/0.0.11740560 |
| Earlier deployment of the same contract (named `AlterWallet` then; the gate-run links below used it) | 0.0.11734061 | https://hashscan.io/testnet/contract/0.0.11734061 |
| Decision log (HCS topic) | 0.0.11734142 | https://hashscan.io/testnet/topic/0.0.11734142 |
| Agent account | 0.0.11733148 | https://hashscan.io/testnet/account/0.0.11733148 |
| Owner account | 0.0.11722872 | https://hashscan.io/testnet/account/0.0.11722872 |
| Market-mover account (demo only, see below) | 0.0.11733146 | https://hashscan.io/testnet/account/0.0.11733146 |

From the last full run on 2026-12-04 (UTC, the last entry in the log; two earlier entries are failed runs, kept. In one the mirror node answered 404 for a schedule created seconds before, and the script's price-return step then read a stale price and tried a second move, which failed for lack of HBAR, so nothing moved. In the other the above-limit trade was refused instead of asked, correctly: earlier runs had used up the day's 10 HBAR cap. The script now waits for the mirror node and sizes the run's daily cap to what was already spent), `scripts/gate-run.ts`, all real testnet transactions (log: [docs/gate_run.md](docs/gate_run.md)):

- The owner's seeded history, 20 swaps, each with the memo `alter:seeded-demo-data`: [docs/seed_run.md](docs/seed_run.md). First one: https://hashscan.io/testnet/transaction/0.0.11722872@1796420084.837517396
- The habit found in it: 16 buys of SAUCE within 1 minute of a drop of about 0.5%, 1 HBAR each. Replayed over the same period, the drafted card fires 16 times, each fire paired with one of those 16 buys, and it does not fire for the 4 buys that followed no drop. `gate all` checks this pairing by transaction ID.
- A staged 0.55% drop (market mover): https://hashscan.io/testnet/transaction/0.0.11733146@1796424777.430050119 and the agent's swap in answer, inside the limits: https://hashscan.io/testnet/transaction/0.0.11733148@1796424781.560622725
- Its HCS entry, message 42, carrying the habit's evidence hash: https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11734142/messages/42
- An above-limit trade as a scheduled transaction, not run until the owner signed, then run: https://hashscan.io/testnet/schedule/0.0.11736081
- A refusal with the token banned (no transaction; HCS message 46): https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11734142/messages/46

Earlier examples from the first build:

- Agent trade inside the limits (1 HBAR → SAUCE): https://hashscan.io/testnet/transaction/0.0.11733148@1796415770.396236667
- Contract rejecting an over-limit call with `OverPerTradeLimit(200000001, 200000000)`: https://hashscan.io/testnet/transaction/0.0.11733148@1796414674.184927433
- Contract rejecting a trade while paused with `WalletPaused()`: https://hashscan.io/testnet/transaction/0.0.11733148@1796416252.945171468
- Above-limit trade the agent scheduled (schedule 0.0.11734297) and the owner approved: https://hashscan.io/testnet/transaction/1796415822.395469105
- One HCS entry (message 8, a refusal): https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11734142/messages/8 (the `message` field is base64 JSON)

## Architecture

```
            ┌────────────┐   HTTP    ┌────────────┐  owner-signed calls (demo key)
  Owner ──▶ │  apps/web  │ ────────▶ │  apps/api  │ ─────────────────────────────┐
            │  Next.js   │           │  Fastify   │ ──▶ mirror node (history)     │
            └────────────┘           └─────┬──────┘                               │
                                           ▼                                      ▼
                                     ┌──────────┐                          ┌─────────────┐
                                     │ Postgres │                          │ AlterVault │──▶ SaucerSwap V1
                                     └──────────┘                          │  contract   │    router
                                           ▲                               └─────────────┘
            ┌─────────────┐                │        swap() as the agent           ▲
            │ apps/worker │ ───────────────┘ ─────────────────────────────────────┘
            │ agent loop  │ ──▶ HCS topic (decision log, agent-only submit key)
            └─────────────┘ ◀── pool price (pair reserves via the mirror node)
```

| Package | What it is |
|---|---|
| `packages/core` | Pure code, no I/O: zod schemas, habit extraction (`extractHabits`), habit to card, the replay (`replayCard`), `matchCard(card, market, agent)`, `evaluate(intent, charter, state)`, the sentence renderers. |
| `packages/chain` | Hedera helpers: the swap-history reader and pool price series (testnet and mainnet, read-only), mirror-node reads, pool price and quotes, wallet calls with decoded reverts, scheduled transactions. |
| `packages/db` | Drizzle schema and migrations. `decisions` is append-only (database triggers reject UPDATE, DELETE and TRUNCATE). |
| `apps/api` | REST API: habits (read, arm, reject), Charter, cards, decisions, approvals, wallet controls. The only process that reads `OWNER_KEY`. |
| `apps/worker` | The agent loop and the HCS writer. The only process that reads `AGENT_KEY`. |
| `apps/web` | The dashboard: Wallet (with the Charter), Habits, Activity. |
| `contracts` | `AlterVault.sol`, its Hardhat (Solidity) tests. |
| `scripts` | `seed-history`, `gate`, `gate-run`, `market-mover`, `deploy-wallet`, `create-topic`, `fund`, `check-env`, `wallet-smoke`, `schedule-check`, `create-account`, `demo-seed`. |

### What the agent does every 5 seconds

1. Reads the wallet contract, including its `agent()`. If the owner has revoked the agent's key (`setAgent(0)`) or handed it to another account, no card is evaluated and nothing is sent (prices are still recorded), and the dashboard header says "Agent stopped" with the reason. It resumes on its own once the key is this worker's again.
2. Reads the SaucerSwap V1 pool reserves for each armed card's token (from the pair contract, through the Hedera mirror node) and stores a price point in Postgres.
3. For each armed card, `matchCard()` checks the price move over the card's window, the wait since the card last fired, and the wallet's exposure to the token.
4. For a match it builds an intent from a live router quote and calls `evaluate()`.
5. **allow** → calls `swap()` on the wallet contract. **ask** → creates a scheduled `ownerSwap()` for the owner to sign. **refuse** → nothing.
6. Writes the decision to the HCS topic, then to the database.

## Which checks are on-chain and which are agent-side

| Rule | Agent-side (`evaluate()`) | On-chain (`AlterVault.swap()`) |
|---|---|---|
| Paused | yes | **yes** — `WalletPaused()` |
| Banned token | yes | **yes**, indirectly: a banned token is removed from the contract's allowlist |
| Token on the allowed list | yes | **yes** — `TokenNotAllowed(token)` |
| Per-trade limit | yes (above it → ask) | **yes** — `OverPerTradeLimit(amountIn, limit)` |
| Daily cap (UTC day) | yes | **yes** — `OverDailyCap(spent, amountIn, cap)`, counted by the contract |
| Only the agent can call `swap()` | – | **yes** — `NotAgent()` |
| Maximum slippage | yes | **partly**: the contract does not know the policy. The agent passes `minAmountOut` computed from the spot price and the Charter's maximum slippage, and the SaucerSwap router enforces that number. |
| Card conditions (price move, wait, exposure) | yes | no |

So a compromised or buggy agent process cannot exceed the pause, the token list, the per-trade limit or the daily cap: the contract reverts. It could choose a poor `minAmountOut`, and it could trade when no card matched, but only allowed tokens and only inside the limits.

`ownerSwap()` is owner-only: the token allowlist still applies, the per-trade limit, daily cap and pause do not. The owner can also deposit, withdraw HBAR and tokens, change the agent, pause, and change limits at any time.

All limits are amounts of **HBAR**, the base token the wallet holds. There is no USD oracle.

## Which approval path is live

**The preferred path: a Hedera scheduled transaction.** When a card wants more than the per-trade limit, the agent creates a `ScheduleCreate` wrapping a call to `ownerSwap()` with the owner as payer. The network runs it only once the owner signs the schedule; the agent cannot. If the owner rejects, the agent deletes the schedule. Verified on testnet with `scripts/schedule-check.ts` and in the full run above.

Two honest limits:

- **Demo-only shortcut:** in this build the owner's signature is made by the API with `OWNER_KEY` from `.env` when the owner clicks Approve. The same key signs the other owner actions (save Charter, pause, deposit, withdraw). In a real product the owner would sign in their own wallet and the backend would never hold that key. The dashboard says so on the Wallet panel.
- **Fallback, in the code but not the normal path:** if the agent could not create the schedule, Approve makes the API send `ownerSwap()` directly with `OWNER_KEY`. The decision feed says which path ran.

The API has no login. It binds to localhost and is meant for a local demo.

## The HCS log

The topic's submit key is the agent's key and it has no admin key, so only the agent can add entries and nobody can edit or delete them. Entries are JSON under 1 KB:

```json
{"v":1,"type":"decision","agent":"0.0.11733148","intentHash":"…","cardId":"…","verdict":"refuse","failedCheck":"token_banned","charterHash":"…","txId":null,"evidenceHash":"…","ts":"2026-12-04T20:25:23.000Z"}
```

- `type: "charter"` — the hash of each Charter version, written before any decision made under it.
- `type: "decision"` — every allow, ask and refuse; a second entry with `event: "approved"` or `"rejected"` when the owner answers an ask.
- `evidenceHash` on a decision is the sha256 of the habit and its evidence trade IDs: it ties what the agent did to the trades it learned from.
- `type: "card_update"` — a change to a card the owner accepted and confirmed from a suggestion, as a diff (`{"action.sizeAmount": [5, 2]}`).

The log is **tamper-evident, nothing more**. It shows what the agent recorded, in order, with consensus timestamps. It does not prove the agent's reasoning was right, and it is not a claim of verified reasoning, learning or profit.

## Reading any account

The Habits panel has a "try any account ID" box. Give it any Hedera account on testnet or mainnet and it reads that account's SaucerSwap V1 history and shows the habits it finds, view only. Arming is offered only for the owner's own testnet account.

Limits of the reader, stated plainly:

- Only direct calls to a SaucerSwap **V1** router count. V2 swaps and swaps made through another contract (including Alter's own wallet) are not read.
- At most the 200 most recent swaps in the last 365 days, and prices for the 6 most traded tokens.
- A busy mainnet pool's price series is cut to its most recent 3000 points, so older trades can lack price context. The panel says so when it happens.

## Run it

### With Docker

```sh
cp .env.example .env        # optional; fill in to connect to Hedera testnet
docker compose up --build
```

This starts Postgres, applies the migrations, then starts the API, the worker and the web app. Without a `.env` everything still starts; the worker reports that it is idle and the dashboard says what is missing. Compose gives the owner key only to the API and the agent key only to the worker.

- Dashboard: http://localhost:3000
- API health: http://localhost:3001/health

### Without Docker

Needs Node 22.10 or newer, pnpm 12 and a Postgres you can reach (`docker compose up -d postgres` gives you one).

```sh
cp .env.example .env
pnpm install
pnpm --filter "!@alter/contracts" -r build
pnpm db:migrate
pnpm dev:api                # http://localhost:3001
pnpm dev:worker
pnpm dev:web                # http://localhost:3000
```

### Demo mode (`ALTER_DEMO`)

The owner account's history in this repo is seeded demo data (see Disclosures). The app shows seeded trades and the saved sample history only in demo mode, and labels them; with demo mode off it shows live data only. So **to run the demo, add this line to `.env` and restart the api and worker:**

```sh
ALTER_DEMO=1
```

| | `ALTER_DEMO=1` | unset or `0` |
|---|---|---|
| Seeded trades and the sample history | shown, each labelled "Seeded demo data" | left out; Habits says how many were left out |
| `GET /habits` for the seeded owner account | 1 habit | 0 habits |
| `POST /habits/arm` for that habit | arms the card | 404 |
| Dashboard | a "Demo data" badge in the header and a note on the dashboard | no badge |
| `seed-history`, `demo-seed`, `gate-run`, gate G | run | stop at once with a message giving the line above |

`gate-run` also checks that the running API reports demo mode, so a stack started before the line was added is caught before anything is sent.

### Setting up Hedera testnet from scratch

1. Create a testnet account at https://portal.hedera.com (ECDSA key) and put it in `.env` as `OWNER_ACCOUNT_ID` / `OWNER_KEY`.
2. `pnpm --filter @alter/scripts create-account AGENT 30` and `... create-account MARKET_MOVER 10` create the other two accounts and save them to `.env`.
3. `pnpm --filter @alter/scripts check-env` checks everything without printing a key.
4. `sh contracts/docker.sh compile` compiles the contract, then `pnpm --filter @alter/scripts deploy-wallet` deploys it, allows SAUCE (which also associates the wallet with the token, as Hedera requires) and deposits 30 HBAR.
5. `pnpm --filter @alter/scripts create-topic` creates the HCS topic.
6. For the demo price move: `pnpm --filter @alter/scripts fund MARKET_MOVER 600`.

### Tests

```sh
pnpm --filter "!@alter/contracts" -r --workspace-concurrency=1 test    # unit tests for core, chain, api, worker and web
sh contracts/docker.sh test                  # 27 Solidity tests, one per revert path and more
```

The api and worker test scripts build `@alter/core`, `@alter/chain` and `@alter/db` first (and chain's builds core), because the apps import those packages from their built `dist`: tests cannot pass against a stale build. Run the packages one at a time, as above, so two builds of the same package do not overlap.

Hardhat runs in a Linux container (`contracts/docker.sh`) because Hardhat's native binary is blocked by Windows Application Control on the development machine. On a machine without that restriction, `pnpm --filter @alter/contracts test` works directly.

### Commands

| Command | What it does |
|---|---|
| `pnpm --filter @alter/scripts market-mover 0.6` | Moves the SAUCE pool price up about 0.6% with one real swap from the market-mover account. Negative moves it down. |
| `pnpm --filter @alter/scripts seed-history` | **Seeded demo data.** Makes about 20 real testnet swaps for the owner that show one habit (see Disclosures). Takes about 35 minutes. Needs `ALTER_DEMO=1`. |
| `pnpm --filter @alter/scripts gate all` | The read-only gates: unit tests, live history read, the three sample accounts through the API. Gate G needs `ALTER_DEMO=1`. |
| `pnpm --filter @alter/scripts gate-run` | The whole flow on testnet against the running stack: history, habits, replay, arm, a real swap, a scheduled transaction, a refusal. Sends real transactions. Needs `ALTER_DEMO=1`, in `.env` and in the running API. |
| `pnpm --filter @alter/scripts demo-seed` | Writes a demo Charter and one armed card straight to the database (older demo; the card has no habit). Needs `ALTER_DEMO=1`. |
| `pnpm --filter @alter/scripts wallet-smoke` | One real agent swap through the wallet, then an over-limit call that must revert. |
| `pnpm --filter @alter/scripts schedule-check` | Proves a scheduled `ownerSwap()` runs only after the owner signs. |
| `pnpm --filter @alter/scripts fund AGENT 20` | Sends test HBAR from the owner to another account in `.env`. |
| `pnpm db:generate` | Generates a migration after editing `packages/db/src/schema.ts`. |

## Disclosures

- **Testnet only.** Test HBAR and testnet SAUCE have no value.
- **The price move in the demo is induced.** The testnet HBAR/SAUCE pool barely moves on its own, so `scripts/market-mover.ts` makes a real swap from a second account we control (0.0.11733146) to move the price by a chosen percent. It is a separate account, not part of the agent, and the agent is not told when it runs: it only sees the pool price change. The agent's reaction is real; the market event is staged.
- **Seeded demo data.** A new wallet has no history, so `scripts/seed-history.ts` gave the owner account one: about 20 real testnet buys of SAUCE, 16 of them a few seconds after a drop of about 0.5% that the market-mover account made on purpose, 4 with no drop before them. They are real swaps on real testnet liquidity, and they are staged. Each carries the memo `alter:seeded-demo-data`; the dashboard marks them and any habit built on them "Seeded demo data". The full list with links is in [docs/seed_run.md](docs/seed_run.md).
- **Small numbers.** Dips in the demo are about 0.5% and trades about 1 HBAR, because moving the pool further costs more test HBAR than the accounts hold.
- **Demo-only owner key** in the backend, as described above.
- **Free text is compiled to a card the owner confirms, and never reaches the executor.** A card comes from trade history or from the owner's own text; text is turned into card fields, shown with its assumptions, and armed only when the owner confirms. The worker executes cards, never text. No social feeds and no token metadata reach a prompt; a token's symbol is shown only if it is a short plain name.
- **Self-hosted and single-user.** Keys live only in the owner's own environment.
- **The vault limits loss, not judgment.** It caps what the agent can spend per trade and per day; it does not decide whether a trade is wise.
- **What "learns" means here.** Alter measures what the owner did (medians over their own trades) and proposes a rule the owner must approve. It is not a trained model, and it makes no claim about profit and no comparison against other strategies. The metrics section shows factual figures only (such as average buy price and value at current pool price), each labelled as such.
- **Approving later can fail.** A scheduled trade fixes its smallest acceptable output at the price the agent saw. If the price has moved back up by the time the owner signs, the swap can revert; nothing is traded in that case.
- **Unconfirmed:** the hackathon deadline and track rules could not be read by the tooling (see [STEP0_REPORT.md](STEP0_REPORT.md)); check them on the event page.

## Roadmap

- **Browser wallet signing:** owner actions (Charter, pause, approvals, agent key) signed in the owner's own wallet, so the backend holds no owner key.
- **Client-side encryption** of the owner's data and keys.

## Configuration

Every variable is listed with a one-line comment in [.env.example](.env.example). `.env` is git-ignored and must never be committed. For the demo, `ALTER_DEMO=1` must be set (see [Demo mode](#demo-mode-alter_demo)).

## More

- [DEMO.md](DEMO.md): the exact commands and clicks for a 3-minute demo.
- [AI_USAGE.md](AI_USAGE.md): which files were AI-written and how.
- [STEP0_REPORT.md](STEP0_REPORT.md): what was verified before building, with sources.
- [docs/brief.md](docs/brief.md), [docs/harness.md](docs/harness.md): the plan for the history pivot, its stages and gates.
- [docs/gate_log.md](docs/gate_log.md), [docs/gate_run.md](docs/gate_run.md), [docs/review_log.md](docs/review_log.md): what the gates and the independent reviews found.

## License

TBD
