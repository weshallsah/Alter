![alter](brand/banner.png)

alter learns the habits in how you trade, turns each one into a card you can replay and arm, and runs it for you from a vault you own, inside limits you set. it checks with you first when a trade is bigger than you allowed. it runs on **Base Sepolia** (chain id 84532), a test network.

Alter was first built on Hedera for ETHGlobal Agentic Markets and was ported to Base for this quest.

## read this first

- **the test tokens are not real stocks.** `tAAPL`, `tNVDA` and `tTSLA` are play tokens we deploy on Base Sepolia for the demo. they are named "Test AAPL (testnet, not a real stock)" and so on. they carry no claim on any company's shares and have no value.
- **tokenized stocks are only for eligible people outside the United States.** real tokenized stocks are not offered to people in the US. alter's test tokens are not that product, and nothing here invites anyone to buy a real one.
- Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S.
- **alter is not for people in the united states or in sanctioned or restricted jurisdictions, and not for anyone under 18.** the app asks you to confirm this before it shows anything.
- **alter gives no investment advice.** it finds patterns in what you already did and runs the rule you approve. it makes no claim about profit, and a rule fitted to your past promises nothing about the future.
- testnet only. test ETH has no value, and nothing here touches mainnet.

## the idea in one minute

every trading bot makes you write rules. most people can't, but they already have habits, for example buying a stock after it dips half a percent, usually the same size. alter finds that pattern in your past trades with plain code, no model guessing.

the habit becomes a card. before you turn it on, alter replays it over your own history so you can see it would have fired when you actually traded. you arm it, and from then on the agent watches the pool and trades for you when the same thing happens again.

## what you do in the app

1. connect your own wallet: any browser wallet found in the browser (MetaMask, Rainbow, Rabby, Coinbase Wallet, Trust and others) or WalletConnect (any other wallet, by QR code or on mobile). the app asks it to switch to Base Sepolia (84532) and refuses any other chain. sign-in is a signed message (EIP-191), no gas.
2. habits shows what alter found in your trades.
3. arm a card. you create your vault from your own wallet, allow the stock and put ETH in. you can also make your own card and set every number yourself. several cards can be armed at once, including several on the same stock (an exact copy of an armed card is refused, and at most 10 cards are armed per owner).
4. the dashboard shows the agent's trades as they happen.
5. approvals is where a trade over your limit waits for your ok. nothing runs until you give it, and a request expires after 30 minutes.
6. charter is your limits. change one any time, from your wallet.
7. chat does what the app does without leaving it. ask "why did you buy?" and it answers with sources from the log. ask it to make a card, deposit, withdraw, approve a trade or change a limit and that step opens in the chat. you still sign every change in your wallet.

turn on advanced in the account menu to see the agent console, a step by step trace of every decision.

pages that are not yet confirmed working on Base are listed in `docs/base/handover.md`.

## how it works

three things run. the web app is what you click. the api logs you in, reads your history and prepares owner actions. the worker is the agent, it wakes up every 5 seconds (`WORKER_INTERVAL_MS`).

each pass the worker reads the pool price, checks every armed card against it, and when a card matches it asks one function, `evaluate()` in `packages/core/src/evaluate.ts`, what to do. there are three answers.

- allow: the trade is inside every limit, so the agent calls `swap()` (a buy) or `sell()` (a sale) on your vault and it happens.
- ask: the only problem is that the trade is bigger than your per-trade limit. the agent writes an approval row that expires after 30 minutes. you approve it in the app and your own wallet sends `ownerSwap` or `ownerSell`. the approval is bound to the exact token, amount and minimum output the agent proposed.
- refuse: it breaks a rule (paused, token not allowed, daily cap used up, slippage), so nothing trades and the log says which rule.

every decision, refusals included, is stored in the append-only `decisions` table in postgres (triggers reject updates and deletes). the vault's own `Swapped` and `Sold` events and Basescan links are the on-chain proof of what traded. there is no separate on-chain decision log, and the table is a record of what the agent did, not proof that it was right.

## the agent can buy and sell

a card is either a buy card or a sell card (`side` in `packages/core/src/schemas.ts`). the vault has both `swap()` (ETH for token) and `sell()` (token for ETH) for the agent, and `ownerSwap()` / `ownerSell()` for you. a sale is held to the same per-trade limit and daily cap as a buy: the ETH it brings in is measured after the swap, and over either limit the whole sale reverts. a vault from before selling existed cannot sell, the worker skips it (`vault_cannot_sell`). every vault deployed for Base reports `version() == 2`.

## your vault

`AlterVault` is a small contract you own that holds the ETH the agent trades with. it swaps through the Uniswap V2 router on Base Sepolia. the agent's key can call `swap()` and `sell()`, and the contract itself checks the pause, the token allowlist, the per-trade limit and the daily cap. a buggy or hacked agent still cannot go past them, the call reverts.

you can withdraw, pause, change limits, change the allowlist or take the agent's key away at any time, from your own wallet. the backend never holds your key.

there is no owner key on the server. the owner is whatever wallet you connect. the only static keys in the project are:

- the agent key (worker): signs `swap()` and `sell()` only.
- the deployer key: deploys the test tokens and pools, testnet demo only.
- the market-mover key: makes a real swap to move a test pool's price for the demo, testnet demo only.

a throwaway in-memory owner is allowed only inside the scripted smoke test (dev only, never written to disk).

the vault limits how much the agent can spend, so how much it can lose. it does not judge whether a trade is smart.

## safety limits

the demo values are in `scripts/base-deploy.ts`:

| limit | demo value |
|---|---|
| per trade (`perTradeLimit`) | 0.0002 ETH |
| daily cap (`dailyCap`) | 0.002 ETH |
| vault deposit | 0.005 ETH |
| pool seed per test token | 0.01 ETH |
| smallest card size (`CARD_MIN_SIZE_ETH`) | 0.00005 ETH |
| approval life | 30 minutes |
| agent fee budget (`MAX_AGENT_GAS_ETH_PER_OWNER_DAY`) | 0.002 ETH a day per owner (default) |

contract calls the app sends carry gas caps (`CALL_GAS_CAPS` in `packages/core`). the app refuses any chain other than 84532.

## how a habit is found

a buy is a swap of ETH for a token, and its dip is how much the pool price fell just before it. alter tries windows of 1, 5, 15, 60 and 240 minutes and keeps the shortest one that explains most of your buys. sells get the same treatment on the other side.

a habit needs at least 5 trades of one stock after a move of 0.2% or more. fewer and you get "0 habits found", never a forced one. a move you caused yourself doesn't count.

the card triggers at 0.8x your median move, trades your median size, and waits half your usual gap between trades. you can edit every number before arming. a card stops buying when the stock reaches 50% of the wallet.

the replay uses the same matching code as the live agent, over the same history, and shows matched, extra and missed counts. no profit or loss numbers anywhere.

history on Base means the vault's own trades (its `Swapped` and `Sold` events) plus seeded history, with pool prices rebuilt from the pair's `Sync` events. trades you made on other venues are out of scope.

## where the llm is

habits, the replay and every trade decision are plain code. the llm (claude) does three optional things. it picks the best of three code written sentences to describe a habit. it turns a rule you type into card fields, quoting your exact words for each one, and you confirm before anything arms. it powers chat, which reads the log to answer and opens the step you asked for, but every change it prepares is still signed by you.

the worker never sees text, only confirmed cards. without `LLM_API_KEY` the app still works, chat just says it needs a key.

## what's in the repo

`apps/web` is the app (Next.js 16), with the owner's own wallet (browser wallets, or WalletConnect).

`apps/api` is the rest api: sign-in, habits, cards, charter, approvals, chat. every query is scoped to the logged in account.

`apps/worker` is the agent loop, orders and approvals.

`packages/core` is pure code with no I/O: habit extraction, the replay, `matchCard()` and `evaluate()`. the only path to a trade goes through here.

`packages/chain` is the viem helpers: pool prices, vault calls with decoded reverts, chunked log scanning, history, sign-in verification.

`packages/db` is the drizzle schema. the decisions table is append only.

`contracts` is `AlterVault.sol`, `TestStock.sol` and the tests. `scripts` is the Base deploy and check scripts.

architecture notes for the port are in `docs/base/`. the old docs from the first version are kept under `docs/hedera/` as an archive and are not maintained.

## run it (local Docker Compose only)

requirements: Docker with Compose, a Base Sepolia RPC (the public one works for reads), a wallet with a little Base Sepolia ETH, and for the agent a funded agent account.

```sh
cp .env.example .env
docker compose up --build
# if the agent keys live in .env.base, use this instead so compose reads both files:
pnpm stack
```

this starts postgres, runs migrations once, then the api, worker and web app. the app is on http://localhost:3000 and the api health check on http://localhost:3001/health. nothing is hosted anywhere.

**environment variables the Base code reads** (see `packages/chain/src/env.ts` and `.env.example`):

| variable | meaning |
|---|---|
| `BASE_RPC_URL` | JSON-RPC endpoint, default `https://sepolia.base.org` |
| `BASE_CHAIN_ID` | must be `84532` or the code refuses to run |
| `BASESCAN_URL` | explorer, default `https://sepolia.basescan.org` |
| `V2_ROUTER`, `WETH` | Uniswap V2 router and WETH on Base Sepolia (required) |
| `BASE_LOGS_MAX_RANGE` | blocks per `eth_getLogs` request, default 200 |
| `AGENT_KEY` | agent private key (worker only) |
| `DATABASE_URL`, `SESSION_SECRET`, `APP_ORIGIN`, `PROXY_SECRET` | database and sessions |
| `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY` | optional, for chat and wording |
| `TOKENIZED_STOCKS_API_URL` | optional override for the reference stock list used by the deploy script |

there is no `OWNER_KEY`: the owner signs in their own wallet.

wallets: browser wallets (EIP-6963, or `window.ethereum`) always work. to also offer WalletConnect, get a free project id at dashboard.reown.com and set `NEXT_PUBLIC_WC_PROJECT_ID` (it is inlined at build time, so set it before `docker compose build`). without one, the WalletConnect option shows as disabled and only wallets installed in the browser work. the app still holds no owner key either way. `.env` and `.env.base` are git ignored, never commit or print them.

without docker you need node 22.10+, pnpm and a postgres you can reach:

```sh
pnpm install
pnpm --filter "!@alter/contracts" -r build
pnpm db:migrate
pnpm dev:api
pnpm dev:worker
pnpm dev:web
```

to repeat the demo by hand see [docs/base/run-demo.md](docs/base/run-demo.md).

## tests and builds

```sh
pnpm -r --workspace-concurrency=1 test            # all packages (contracts is skipped by pnpm on Windows)
pnpm --filter "!@alter/contracts" -r build        # tsc and the Next.js build
sh contracts/docker.sh test                       # solidity tests in a container
pnpm --filter @alter/web e2e                      # playwright specs against a mock api
```

last verified in the handover on 2026-12-12: core 149, chain 117, db 30, web 320, api 277, worker 88 tests green; solidity 40 passing. `contracts/docker.sh` bumps `contracts/package.json`, revert it with `git checkout -- contracts/package.json`.

## disclosures

the price moves in a demo are staged. a test pool barely moves on its own, so a second account we control (the market mover) makes a real swap to move it. the agent is not told when that runs, it only sees the price change, so its reaction is real but the market event isn't.

a demo owner's history can be seeded, and the app marks habits built on seeded data.

the numbers are tiny on purpose: trades of about 0.0001 ETH, because the test ETH we hold is limited.

"learns" means alter measures what you did (medians over your own trades) and proposes a rule you approve. it isn't a trained model and it makes no claim about profit.

an approved ask can still fail. the approval fixes its minimum output at the price the agent saw, so if the price moved before you approved, the swap reverts and nothing trades.

the logo, wordmark and app icon are in `brand/`. which parts were written with ai is in `AI_USAGE.md`.

## license

MIT, see `LICENSE`.
