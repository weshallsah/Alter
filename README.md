# Alter

**Your trading alter ego, under your rules.** Alter is a control dashboard for a personal trading agent on Hedera testnet, built for the ETHGlobal Agentic Markets hackathon (Hedera track).

- The owner writes a **Charter**: allowed tokens, banned tokens, a per-trade limit, a daily cap, a maximum slippage, and a statement in their own words.
- The owner teaches **pattern cards** in plain language ("when SAUCE rises 0.5% within 1 minute, buy 1 HBAR of it"). An LLM turns the text into a structured rule; the owner reads it back as one sentence and approves it.
- The agent has its own Hedera account and trades on SaucerSwap **only through the owner's wallet contract**, which enforces the limits on-chain.
- Every decision, including refusals, is written to a Hedera Consensus Service (HCS) topic.

> **Testnet only.** This is a hackathon project. It is not financial advice, it holds no real funds, and it must not be pointed at mainnet. The code refuses to start a signer on any network other than testnet.

## Three levels of autonomy

| Situation | Verdict | What happens |
|---|---|---|
| Inside every Charter limit | **allow** | The agent trades on its own through the wallet contract. |
| Above the per-trade limit, everything else fine | **ask** | The agent schedules the trade on Hedera. It runs only if the owner signs. |
| Against the Charter: paused, banned token, token not on the allowed list, slippage too high, daily cap used up | **refuse** | Nothing is traded. The decision names the rule that was broken. |

**The LLM never approves a trade.** It is used in exactly one place: reading the owner's card text into fields at teach time. Whether a trade happens is decided by deterministic code (`evaluate()` in `packages/core`) and by the wallet contract.

## Live on Hedera testnet

| What | ID | Link |
|---|---|---|
| Wallet contract (`AlterWallet`) | 0.0.11734061 | https://hashscan.io/testnet/contract/0.0.11734061 |
| Decision log (HCS topic) | 0.0.11734142 | https://hashscan.io/testnet/topic/0.0.11734142 |
| Agent account | 0.0.11733148 | https://hashscan.io/testnet/account/0.0.11733148 |
| Owner account | 0.0.11722872 | https://hashscan.io/testnet/account/0.0.11722872 |
| Market-mover account (demo only, see below) | 0.0.11733146 | https://hashscan.io/testnet/account/0.0.11733146 |

Examples from the build, all real testnet transactions:

- Agent trade inside the limits (1 HBAR → SAUCE): https://hashscan.io/testnet/transaction/0.0.11733148@1796415770.396236667
- Contract rejecting an over-limit call with `OverPerTradeLimit(200000001, 200000000)`: https://hashscan.io/testnet/transaction/0.0.11733148@1796414674.184927433
- Contract rejecting a trade while paused with `WalletPaused()`: https://hashscan.io/testnet/transaction/0.0.11733148@1796416252.945171468
- Above-limit trade the agent scheduled (schedule 0.0.11734297) and the owner approved: https://hashscan.io/testnet/transaction/1796415822.395469105
- One HCS entry (message 8, a refusal): https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11734142/messages/8 (the `message` field is base64 JSON)

## Architecture

```
            ┌────────────┐   HTTP    ┌────────────┐  owner-signed calls (demo key)
  Owner ──▶ │  apps/web  │ ────────▶ │  apps/api  │ ─────────────────────────────┐
            │  Next.js   │           │  Fastify   │ ──▶ LLM (card text → fields)  │
            └────────────┘           └─────┬──────┘                               │
                                           ▼                                      ▼
                                     ┌──────────┐                          ┌─────────────┐
                                     │ Postgres │                          │ AlterWallet │──▶ SaucerSwap V1
                                     └──────────┘                          │  contract   │    router
                                           ▲                               └─────────────┘
            ┌─────────────┐                │        swap() as the agent           ▲
            │ apps/worker │ ───────────────┘ ─────────────────────────────────────┘
            │ agent loop  │ ──▶ HCS topic (decision log, agent-only submit key)
            └─────────────┘ ◀── pool price (pair reserves via the mirror node)
```

| Package | What it is |
|---|---|
| `packages/core` | Pure code, no I/O: zod schemas, `evaluate(intent, charter, state)`, `matchCard(card, market, agent)`, the card sentence renderer, the feedback rule. |
| `packages/chain` | Hedera helpers shared by api, worker and scripts: mirror-node reads, pool price and quotes, wallet calls with decoded reverts, scheduled transactions. |
| `packages/db` | Drizzle schema and migrations. `decisions` is append-only (database triggers reject UPDATE, DELETE and TRUNCATE). |
| `apps/api` | REST API: Charter, cards and LLM compile, decisions, approvals, wallet controls. The only process that reads `OWNER_KEY`. |
| `apps/worker` | The agent loop and the HCS writer. The only process that reads `AGENT_KEY`. |
| `apps/web` | The dashboard: Wallet, Teach, Activity and Controls. Polls every 3 seconds. |
| `contracts` | `AlterWallet.sol`, its Hardhat (Solidity) tests. |
| `scripts` | `deploy-wallet`, `create-topic`, `market-mover`, `demo-seed`, `fund`, `check-env`, `wallet-smoke`, `schedule-check`, `create-account`. |

### What the agent does every 5 seconds

1. Reads the SaucerSwap V1 pool reserves for each armed card's token (from the pair contract, through the Hedera mirror node) and stores a price point in Postgres.
2. For each armed card, `matchCard()` checks the price move over the card's window, the wait since the card last fired, and the wallet's exposure to the token.
3. For a match it builds an intent from a live router quote and calls `evaluate()`.
4. **allow** → calls `swap()` on the wallet contract. **ask** → creates a scheduled `ownerSwap()` for the owner to sign. **refuse** → nothing.
5. Writes the decision to the HCS topic, then to the database.

## Which checks are on-chain and which are agent-side

| Rule | Agent-side (`evaluate()`) | On-chain (`AlterWallet.swap()`) |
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
{"v":1,"type":"decision","agent":"0.0.11733148","intentHash":"…","cardId":"…","verdict":"refuse","failedCheck":"token_banned","charterHash":"…","txId":null,"ts":"2026-12-04T20:25:23.000Z"}
```

- `type: "charter"` — the hash of each Charter version, written before any decision made under it.
- `type: "decision"` — every allow, ask and refuse; a second entry with `event: "approved"` or `"rejected"` when the owner answers an ask.
- `type: "card_update"` — the diff when the owner confirms a change to a card.

The log is **tamper-evident, nothing more**. It shows what the agent recorded, in order, with consensus timestamps. It does not prove the agent's reasoning was right, and it is not a claim of verified reasoning, learning or profit.

## Feedback (stretch)

After the owner rejects two asks from the same card, the agent suggests one rule change: lower the card's size to the per-trade limit, so it stops asking. This is a fixed rule in `packages/core/src/feedback.ts`, not a model. Nothing changes unless the owner confirms; the confirmed diff is logged to HCS.

Not built: choosing between two cards that match at once (today each matching card is evaluated on its own, in the order it was created) and the historical backtest script.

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

### Setting up Hedera testnet from scratch

1. Create a testnet account at https://portal.hedera.com (ECDSA key) and put it in `.env` as `OWNER_ACCOUNT_ID` / `OWNER_KEY`.
2. `pnpm --filter @alter/scripts create-account AGENT 30` and `... create-account MARKET_MOVER 10` create the other two accounts and save them to `.env`.
3. `pnpm --filter @alter/scripts check-env` checks everything without printing a key.
4. `sh contracts/docker.sh compile` compiles the contract, then `pnpm --filter @alter/scripts deploy-wallet` deploys it, allows SAUCE (which also associates the wallet with the token, as Hedera requires) and deposits 30 HBAR.
5. `pnpm --filter @alter/scripts create-topic` creates the HCS topic.
6. For the demo price move: `pnpm --filter @alter/scripts fund MARKET_MOVER 600`.

### Tests

```sh
pnpm --filter "!@alter/contracts" -r test    # 109 unit tests: core, chain, api, worker, web
sh contracts/docker.sh test                  # 27 Solidity tests, one per revert path and more
```

Hardhat runs in a Linux container (`contracts/docker.sh`) because Hardhat's native binary is blocked by Windows Application Control on the development machine. On a machine without that restriction, `pnpm --filter @alter/contracts test` works directly.

### Commands

| Command | What it does |
|---|---|
| `pnpm --filter @alter/scripts market-mover 0.6` | Moves the SAUCE pool price up about 0.6% with one real swap from the market-mover account. Negative moves it down. |
| `pnpm --filter @alter/scripts demo-seed` | Writes a demo Charter and one armed card straight to the database. |
| `pnpm --filter @alter/scripts wallet-smoke` | One real agent swap through the wallet, then an over-limit call that must revert. |
| `pnpm --filter @alter/scripts schedule-check` | Proves a scheduled `ownerSwap()` runs only after the owner signs. |
| `pnpm --filter @alter/scripts fund AGENT 20` | Sends test HBAR from the owner to another account in `.env`. |
| `pnpm db:generate` | Generates a migration after editing `packages/db/src/schema.ts`. |

## Disclosures

- **Testnet only.** Test HBAR and testnet SAUCE have no value.
- **The price move in the demo is induced.** The testnet HBAR/SAUCE pool barely moves on its own, so `scripts/market-mover.ts` makes a real swap from a second account we control (0.0.11733146) to move the price by a chosen percent. It is a separate account, not part of the agent, and the agent is not told when it runs: it only sees the pool price change. The agent's reaction is real; the market event is staged.
- **Synthetic demo data.** `scripts/demo-seed.ts` can write a demo Charter and card to the database. Nothing else is seeded: every decision, transaction and HCS entry shown in the dashboard comes from a real run on testnet. Card thresholds in the demo are small (0.3% to 0.6%) because moving the pool further costs more test HBAR than the accounts hold.
- **Demo-only owner key** in the backend, as described above.
- **No free-text inputs to the agent** other than the owner's own card text at teach time. No social feeds, no token metadata in prompts. The LLM returns the token name exactly as the owner wrote it and code maps it to a token ID.
- **No claims of learning or profit.** The agent follows the owner's rules. The feedback feature is a fixed rule.
- **Unconfirmed:** the hackathon deadline and track rules could not be read by the tooling (see [STEP0_REPORT.md](STEP0_REPORT.md)); check them on the event page.

## Configuration

Every variable is listed with a one-line comment in [.env.example](.env.example). `.env` is git-ignored and must never be committed.

## More

- [DEMO.md](DEMO.md): the exact commands and clicks for a 3-minute demo.
- [AI_USAGE.md](AI_USAGE.md): which files were AI-written and how.
- [STEP0_REPORT.md](STEP0_REPORT.md): what was verified before building, with sources.

## License

TBD
