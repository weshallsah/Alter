![alter](brand/banner.png)

alter reads how you already trade on saucerswap, finds the habit you keep repeating, and runs it for you. it trades from a vault you own, inside limits you set, and checks with you first when a trade is bigger than you allowed. built for ethglobal agentic markets, for hedera's smartest defi agent prize.

watch the demo: https://youtu.be/HTQevTmA6UE

try it at https://app.altrego.org with a hashpack wallet on testnet. the landing is https://altrego.org.

testnet only. test HBAR has no value, nothing here is financial advice, and nothing touches mainnet.

## the idea in one minute

every trading bot makes you write rules. most people can't, but they already have habits. maybe you always buy SAUCE when it drops half a percent, usually 2 HBAR at a time. alter reads your past swaps from the hedera mirror node and finds that pattern with plain code, no model guessing.

the habit becomes a card. before you turn it on, alter replays it over your own history so you can see it would've fired when you actually bought. you arm it, and from then on the agent watches the pool and buys for you when the same thing happens again.

it isn't a guess that people trade like this. we ran alter's own habit finder, read only, over the 31 most active saucerswap traders on mainnet: 13 of the 27 with 5 or more swaps (48%) have a habit alter could arm, typically a buy after a 1% drop. method and limits in [docs/habit-study.md](docs/habit-study.md).

## what you do in the app

1. connect hashpack to log in.
2. habits shows what alter found in your trades, every trade linked to hashscan.
3. arm a card. alter deploys your vault, you allow the token and put HBAR in. you can also make your own card and set every number yourself. one card per token stays armed.
4. the dashboard shows the agent's trades as they happen.
5. approvals is where trades over your limit wait for your ok. nothing runs until you give it.
6. charter is your limits. change one any time, the change is logged on hedera.
7. chat does everything the app does without leaving it. ask "why did you buy?" and it answers with sources from the log. ask it to make a card, deposit, withdraw, approve a trade or change a limit and that step opens right in the chat. you still sign every change in your wallet.

turn on advanced in the account menu to see the agent console, a step by step trace of every decision.

## how it works

![how alter works](docs/architecture.png)

three things run. the web app is what you click. the api logs you in, reads your history, deploys vaults and prepares owner actions. the worker is the agent, it wakes up every 5 seconds.

each pass the worker reads the pool price, checks every armed card against it, and when a card matches it asks one function, `evaluate()`, what to do. there are only three answers.

allow means the trade is inside every limit, so the agent calls `swap()` on your vault and it happens. ask means the only problem is the trade is bigger than your per trade limit, so the agent creates a hedera scheduled transaction that runs only after you approve it. refuse means it breaks a rule (paused, banned token, daily cap used up, slippage), so nothing trades and the log says which rule.

every decision, refusals too, goes to an HCS topic with a hash of the trades the habit was learned from. only the agent can write to it and nobody can edit it, so it's a tamper evident record of what the agent did. it doesn't prove the agent was right.

## the hedera prize

the agent decides and acts on its own. it watches the pool, checks your armed cards, picks allow, ask or refuse for each trade, then swaps or schedules. here's what it covers from the smartest defi agent extra points.

- live data. it reads the SaucerSwap pool price from the mirror node every 5 seconds and reacts to the move.
- guardrails. the vault contract enforces the per trade limit, the daily cap and the token allowlist, and anything over your limit waits for your approval as a scheduled transaction.
- audit trail on HCS. every decision, refusals included, is logged with the rule that decided it and a hash of the trades the habit came from.

it doesn't do multiple agents, x402 or an on-chain agent identity.

the decision itself is `evaluate()` in `packages/core/src/evaluate.ts`, called from the agent loop in `apps/worker/src/agent.ts`. the real swap from the demo is https://hashscan.io/testnet/transaction/0.0.11744667@1796494424.919612118

## your vault

`AlterVault` is a small contract you own that holds the HBAR the agent trades with. the agent's key can call one function, `swap()`, and the contract itself checks the pause, the token allowlist, the per trade limit and the daily cap. a buggy or hacked agent still can't go past them, the call reverts.

you can withdraw, pause, change limits or take the agent's key away at any time, all from your own wallet. the backend never holds your key. the only keys on the server are the agent's (trades) and a deployer's (pays about 2.1 test HBAR per new vault).

the vault limits how much the agent can spend, so how much it can lose. it doesn't judge whether a trade is smart.

## how a habit is found

a buy is a swap of HBAR for a token, and its dip is how much the pool price fell just before it. alter tries windows of 1, 5, 15, 60 and 240 minutes and keeps the shortest one that explains most of your buys.

a habit needs at least 5 buys of one token after a drop of 0.2% or more. fewer and you get "0 habits found", never a forced one. a drop you caused yourself by selling doesn't count.

the card triggers at 0.8x your median dip, buys your median size, and waits half your usual gap between trades. you can edit every number before arming.

the replay uses the same matching code as the live agent, over the same history, and shows matched, extra and missed counts. no profit or loss numbers anywhere, because a card fitted to your past can't promise anything about the future.

## where the llm is

habits, the replay and every trade decision are plain code. the llm (claude) does three optional things. it picks the best of three code written sentences to describe a habit. it turns a rule you type into card fields, quoting your exact words for each one, and you confirm before anything arms. it powers chat, which reads the log to answer and opens the step you asked for, but every change it prepares is still signed by you.

the worker never sees text, only confirmed cards. without `LLM_API_KEY` the app still works, chat just says it needs a key.

## live on testnet

agent account 0.0.11744667, decision log topic 0.0.11744683, vault deployer 0.0.11746818. the market mover 0.0.11733146 is a second account we control, explained under disclosures.

from the demo recording on 5 dec 2026, all real testnet transactions:

- a vault deployed for the demo owner: https://hashscan.io/testnet/contract/0.0.11749671
- the agent buying 2 HBAR of SAUCE after a 0.7% dip: https://hashscan.io/testnet/transaction/0.0.11744667@1796494424.919612118
- a trade over a 1 HBAR limit, scheduled until the owner approved it: https://hashscan.io/testnet/schedule/0.0.11749754
- the decision log: https://hashscan.io/testnet/topic/0.0.11744683

## why hedera

two parts of alter would be hard or too expensive to do elsewhere.

the decision log. the agent writes every decision, refusals too, to an HCS topic. a message costs about 0.001 HBAR at a fixed price, so logging every check is affordable even when nothing trades. on a chain where fees follow gas prices, logging refusals would be the first thing cut.

the approval step. a trade over your limit becomes a native hedera scheduled transaction that only runs once you sign it. there is no relayer, no extra contract and no off chain queue holding the trade. the network holds it until you approve or it expires.

the rest uses hedera too. `AlterVault` is a hedera smart contract that associates its tokens through the HTS system contract (`0x167`). trades go through saucerswap. habits and prices are read from the mirror node. you log in and sign with hashpack.

## hedera impact

every active user creates real network activity, not just reads.

| action | hedera transactions |
|---|---|
| arm the first card | 1 vault contract deploy, token association through HTS, the owner's deposit and limits |
| each trade the agent makes | 1 contract call (`swap()`) and 1 HCS message |
| each refusal | 1 HCS message |
| each trade over the limit | 1 scheduled transaction and the owner's signature, plus 1 HCS message |
| each charter change | 1 or more owner calls on the vault (`setLimits`, `setTokenAllowed`) |

an illustration, not a measurement: a user with one armed card that triggers 3 times a day, refuses 2 times and asks once every other day makes about 9 to 10 transactions a day. 1,000 such users is about 10,000 transactions a day. 10,000 users is about 100,000 a day, a little over 1 TPS on average from users who would otherwise make a few swaps a week by hand.

every user needs a hedera account, and every vault is a new contract on hedera. the plan to reach new users, including people without an account yet, is in [docs/business.md](docs/business.md).

## what's in the repo

`apps/web` is the app, next 16, wallet through walletconnect.

`apps/api` is the rest api. wallet log in, habits, cards, charter, approvals, chat, vault deploy. every query is scoped to the logged in account.

`apps/worker` is the agent loop and the HCS writer.

`packages/core` is pure code with no I/O. habit extraction, the replay, `matchCard()` and `evaluate()`. the only path to a trade goes through here.

`packages/chain` is the hedera helpers. history reader, pool prices, vault calls with decoded reverts, scheduled transactions.

`packages/db` is the drizzle schema. the decisions table is append only, triggers reject updates and deletes.

`contracts` is `AlterVault.sol` and its tests. `scripts` is the setup and demo scripts.

## run it

with docker, this starts postgres, runs migrations, then the api, worker and web app. without a `.env` it still starts and the app tells you what's missing.

```sh
cp .env.example .env
docker compose up --build
```

the app is on http://localhost:3000 and the api health check on http://localhost:3001/health.

without docker you need node 22.10+, pnpm and a postgres you can reach.

```sh
cp .env.example .env
pnpm install
pnpm --filter "!@alter/contracts" -r build
pnpm db:migrate
pnpm dev:api
pnpm dev:worker
pnpm dev:web
```

every env variable has a one line comment in `.env.example`. `.env` is git ignored, never commit it. to set up testnet accounts from scratch, `pnpm --filter @alter/scripts create-account AGENT 30` makes the agent and `pnpm --filter @alter/scripts check-env` checks everything without printing a key.

tests, the second one runs the solidity tests in a container.

```sh
pnpm --filter "!@alter/contracts" -r test
sh contracts/docker.sh test
```

to make the price dip for a demo, this moves the SAUCE pool about 0.7% down with one real swap. a positive number moves it up.

```sh
pnpm --filter @alter/scripts market-mover -0.7
```

## disclosures

the price moves in the demo are staged. the testnet SAUCE pool barely moves on its own, so `scripts/market-mover.ts` swaps from a second account we control to move it. the agent isn't told when that runs, it only sees the price change, so its reaction is real but the market event isn't.

the demo owner's history is seeded. a new wallet has no trades, so `scripts/seed-history.ts` made real testnet swaps that show one habit. each carries the memo `alter:seeded-demo-data` and the app marks habits built on them.

the numbers are small, dips around half a percent and trades of 1 to 2 HBAR, because moving the pool further costs more test HBAR than we have.

"learns" means alter measures what you did (medians over your own trades) and proposes a rule you approve. it isn't a trained model and it makes no claim about profit.

an approved ask can still fail. the scheduled trade fixes its minimum output at the price the agent saw, so if the price bounced back before you approved, the swap reverts and nothing trades.

more in `DEMO.md` (the demo click by click) and `AI_USAGE.md` (which parts were written with ai). the logo, wordmark and app icon (svg, and png from 128 to 1024) are in `brand/`.

## license

MIT, see `LICENSE`.
