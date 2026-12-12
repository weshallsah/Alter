![alter](brand/banner.png)

# Alter: a trading agent for stock tokens on Base

**Base Stocks Maxxing Season · Track: Agentic Stock Finance**

Alter learns the habits in how you trade stock tokens and turns each one into a card. You can replay a card over your own history, then arm it. The agent runs your armed cards from a vault that you own, inside limits the vault contract enforces. When a trade is bigger than you allowed, it asks you first.

It runs on **Base Sepolia** (chain id 84532), a test network.

> **Read this first**
> - `tAAPL`, `tNVDA` and `tTSLA` are **test tokens, not real stocks**. They are named "Test AAPL (testnet, not a real stock)" and so on, carry no claim on any company's shares and have no value.
> - Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S. Alter's test tokens are not that product, and nothing here invites anyone to buy a real one.
> - Alter is not for people in the United States, in sanctioned or restricted jurisdictions, or under 18. The app asks you to confirm this before it shows anything.
> - **Not investment advice.** Alter finds patterns in what you already did and runs the rules you approve. It makes no claim about profit.
> - Testnet only. Test ETH has no value, and nothing here touches mainnet.

## Why it fits Agentic Stock Finance

Most trading bots make you write rules. Most people can't, but they already have habits, such as buying a stock after it dips half a percent, usually in the same size. Alter does four things with that:

1. **Finds your habits.** Plain code (no model guessing) reads your past trades and finds the moves you repeat.
2. **Makes them safe to delegate.** Each habit becomes a card. Before you arm it, Alter replays it over your history so you can see it would have fired when you actually traded.
3. **Trades for you, on a leash.** The agent trades from a vault contract that you own. The contract itself enforces the per-trade limit, the daily cap, the token allowlist and the pause, so even a buggy or hacked agent can't go past them.
4. **Keeps you in charge.** A trade over your limit waits for your approval. You can withdraw, pause, change limits or revoke the agent at any time, from your own wallet.

## What's new in this season

Alter's first version (the habits-as-cards idea, the vault and the allow / ask / refuse flow) was built on Hedera for ETHGlobal Agentic Markets. Everything below was built during the Stocks Maxxing quest period:

- **Ported to Base.** The chain layer was rewritten with viem. `AlterVault` now trades through Uniswap V2 on Base Sepolia, the owner deploys and signs everything from their own wallet (browser wallets or WalletConnect), and sign-in is EIP-191.
- **Stock tokens.** Three labelled test stock tokens and their pools. Symbols and decimals come from the Coinbase Tokenized Stocks API, and reference prices come from Chainlink feeds on Base mainnet (read-only).
- **Buy and sell.** The vault gained `sell()` and `ownerSell()`, and a sale is held to the same limits as a buy.
- **Exit plans.** For each stock you hold, Alter suggests a take-profit and a stop-loss priced against what you actually paid (first in, first out from your own trades), so selling becomes a habit too.
- **Watch.** Alter watches prices and free news for your stocks. When a price pattern and the news agree, it tells you what's likely and the move it would make, then does only what you answer.
- **Coach.** Alter reads why your trades were refused (slippage, daily cap, limits) and tells you the one change that fixes it, as a one-click card edit.
- **Chat.** Ask "why did you buy?" or "when should I sell tAAPL?" in chat, or ask it to make a card, deposit or change a limit. Every change still opens in your wallet for you to sign.
- **Base Builder Codes** (ERC-8021) on the agent's and the owner's transactions, when a code is set.

## Using the app

1. **Connect your wallet**, either a browser wallet (MetaMask, Rabby, Coinbase Wallet and others) or WalletConnect. The app switches you to Base Sepolia and refuses any other chain.
2. **Habits** shows what Alter found in your trades, with an exit plan beside each stock you hold.
3. **Arm a card.** Create your vault from your wallet, allow the stock and deposit ETH. You can also build your own card and set every number yourself. At most 10 cards can be armed per owner.
4. **Dashboard** shows the agent's trades as they happen, plus suggestions, watch alerts and coach fixes.
5. **Approvals** is where a trade over your limit waits for your OK. A request expires after 30 minutes.
6. **Charter** holds your limits. Change them any time, from your wallet.
7. **Chat** does what the app does, without leaving the conversation.

Turn on **advanced** in the account menu to see the agent console, a step-by-step trace of every decision.

## How it works

Three services run:

- **web**: the app you click (Next.js).
- **api**: sign-in, habits, cards, charter, approvals, exits, watch and chat.
- **worker**: the agent. It wakes up every 5 seconds.

On each pass the worker reads the pool prices, checks every armed card and asks one function, `evaluate()` in `packages/core/src/evaluate.ts`, what to do. There are three answers:

- **Allow**: the trade is inside every limit, so the agent calls `swap()` (buy) or `sell()` on your vault.
- **Ask**: the trade is over your per-trade limit. An approval waits 30 minutes, and if you approve it your own wallet sends `ownerSwap` or `ownerSell` for exactly the amount the agent proposed.
- **Refuse**: the trade breaks a rule (paused, token not allowed, daily cap used, slippage). Nothing trades, and the log says which rule. The coach turns repeated refusals into a fix.

Every decision, refusals included, is stored in an append-only `decisions` table. The vault's `Swapped` and `Sold` events, with their Basescan links, are the on-chain record of what traded.

### Where the LLM is (and isn't)

Habits, replays, exit plans, price patterns and every trade decision are plain, tested code. Claude only does the following, and none of it is required:

- It words habits and coach findings.
- It turns a rule you type into card fields, quoting your exact words, which you confirm before anything is armed.
- It scores news headlines for Watch.
- It powers chat.

The worker never acts on free text, only on cards and orders you confirmed. Without `LLM_API_KEY` the app still works.

## Contracts on Base Sepolia

| | address |
|---|---|
| tAAPL (test) | [`0x7112e0d6…9969`](https://sepolia.basescan.org/address/0x7112e0d6cca43cdb58450476d2d3691e00db9969) |
| tNVDA (test) | [`0x42fc8e68…f9c0`](https://sepolia.basescan.org/address/0x42fc8e688be537de87b90bc04ba21fc0ee52f9c0) |
| tTSLA (test) | [`0xcac85009…47ef`](https://sepolia.basescan.org/address/0xcac85009c63e8685256cb729fffbba85830047ef) |
| Uniswap V2 router | [`0x1689E7B1…F602`](https://sepolia.basescan.org/address/0x1689E7B1F10000AE47eBfE339a4f69dECd19F602) |

Each owner deploys their own `AlterVault` from the browser. Full list in [docs/base/deployed.json](docs/base/deployed.json).

## Safety limits (demo values)

| limit | value |
|---|---|
| per trade | 0.0002 ETH |
| daily cap | 0.002 ETH |
| vault deposit | 0.005 ETH |
| smallest card size | 0.00005 ETH |
| approval life | 30 minutes |
| agent gas budget | 0.002 ETH a day per owner |

The only static keys are the **agent** (can call `swap()` and `sell()` only), the **deployer** (test tokens and pools) and the **market mover** (moves a test pool's price for the demo). There is no owner key on the server.

## Run it locally

Requirements: Docker with Compose, and a wallet with a little Base Sepolia ETH. To run the agent you also need a funded agent key.

```sh
cp .env.example .env     # fill in AGENT_KEY / AGENT_ADDRESS at least; every value is explained in the file
docker compose up --build
```

This starts Postgres, runs the migrations, then the api, worker and web app. Open http://localhost:3000. The api health check is at http://localhost:3001/health.

Without Docker you need Node 22.10+, pnpm and a reachable Postgres:

```sh
pnpm install
pnpm --filter "!@alter/contracts" -r build
pnpm db:migrate
pnpm dev:api & pnpm dev:worker & pnpm dev:web
```

To replay the demo by hand, see [docs/base/run-demo.md](docs/base/run-demo.md).

## Tests

```sh
pnpm -r --workspace-concurrency=1 test       # all packages
pnpm --filter "!@alter/contracts" -r build   # type check and Next.js build
sh contracts/docker.sh test                  # Solidity tests in a container
pnpm --filter @alter/web e2e                 # Playwright against a mock api
```

## Repo layout

| path | what |
|---|---|
| `apps/web` | the app (Next.js 16) |
| `apps/api` | REST api, scoped to the signed-in owner |
| `apps/worker` | the agent loop, orders, approvals, watch |
| `packages/core` | pure logic: habits, replay, `matchCard()`, `evaluate()`, exits, watch scoring |
| `packages/chain` | viem helpers: prices, vault calls, log scanning, history |
| `packages/db` | Drizzle schema; the decisions table is append-only |
| `packages/llm` | the Claude provider |
| `contracts` | `AlterVault.sol`, `TestStock.sol` and their tests |
| `scripts` | Base deploy, verify, smoke and market-mover scripts |
| `docs` | design notes for Base, exits, watch and coach; `docs/hedera` is the archive of the first version |

## Disclosures

- **Demo price moves are staged.** A test pool barely moves on its own, so the market mover (an account we control) makes a real swap to move it. The agent isn't told when this happens. It only sees the price change.
- **Demo history can be seeded**, and the app marks habits built on seeded data.
- **Amounts are tiny on purpose** (trades of about 0.0001 ETH), because test ETH is limited.
- **"Learns" means Alter measures** what you did (medians over your own trades) and proposes a rule for you to approve. It is not a trained model.
- **An approved trade can still fail** if the price moved before you approved it. The minimum output is fixed at the price the agent saw.
- **AI usage** is described in [AI_USAGE.md](AI_USAGE.md).

## License

MIT, see [LICENSE](LICENSE).
