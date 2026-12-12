# alter: business model, roadmap and go to market

this is the plan beyond the hackathon. what exists today is in the [readme](../README.md). everything here marked *planned* is not built yet.

## lean canvas

| block | alter |
|---|---|
| **problem** | 1. trading bots make you write rules, and most people can't put their own behaviour into rules. 2. people who do repeat a pattern (buy the dip, same size, same token) do it by hand and miss it when they're away. 3. handing a bot your keys means trusting it with everything. |
| **customer segments** | first: active retail traders on hedera who swap on saucerswap more than a few times a month. later: traders on other EVM DEXes, and wallets that want an "automate this" feature for their users. |
| **unique value proposition** | alter finds the habit you already have in your own trades, shows you it would have fired when you actually bought, and runs it from a vault you own, with limits the contract enforces, not the bot. |
| **solution** | habit extraction from mirror node history (plain code, no model guessing), a replay over your own past, an agent that trades only through `AlterVault.swap()`, scheduled transactions for anything over your limit, and every decision logged on HCS. |
| **channels** | hashpack and saucerswap communities, hedera discord, x/twitter threads showing a habit found from a real wallet, a "what's my habit?" read-only page anyone can try with just an account id. |
| **revenue streams** | *planned*: a small fee on each trade the agent makes (see below), and a paid tier for more armed cards. |
| **cost structure** | hosting (web, api, worker, postgres), hedera fees the agent pays (about 0.06 HBAR per swap and 0.001 HBAR per HCS message), vault deploys paid by the deployer (about 2.1 HBAR each), optional LLM calls for chat. |
| **key metrics** | wallets connected, habits found per wallet, vaults deployed, cards armed, agent trades per day, approval rate on asks, 30 day retention of armed cards. |
| **unfair advantage** | the habit is learned from the owner's own on chain history, and every decision is on a tamper evident HCS log tied to a hash of that history. a copy needs both the extraction and the audit trail, not just a bot. |

## how it makes money (planned)

today the vault charges nothing. the options, in the order we'd try them:

1. **fee per agent trade.** a fee of 0.1% to 0.3% of each trade the agent makes, taken inside `AlterVault.swap()` so it is visible on chain and covered by the same limits. trades you approve after an ask pay the same fee. withdrawals and owner actions are free.
2. **free and paid tiers.** one armed card free, several armed cards, sell side habits and faster checks on a paid tier.
3. **wallet and DEX integrations.** a revenue share with a wallet or DEX that shows "alter found a habit in your trades" to its own users.

the agent already pays its own hedera fees and has a daily fee cap per owner (`MAX_AGENT_GAS_HBAR_PER_OWNER_DAY`), so the cost to serve one user is known and bounded. that is what the fee has to cover.

## roadmap

| when | what |
|---|---|
| now (hackathon) | testnet app: habit extraction for buy the dip habits on HBAR/SAUCE, replay, vault, agent, scheduled approvals, HCS decision log, chat. |
| next 1 to 2 months | outside testers on testnet and a feedback loop (see validation below), more saucerswap pools and tokens, sell habits (take profit after a rise), onboarding for people with no hedera account yet. |
| 3 to 6 months | audit of `AlterVault`, mainnet launch with low default limits, the fee per trade, a second price source (oracle) checked against the pool price, the hedera agent kit as the agent's tool layer. |
| 6 to 12 months | more habit kinds (time of day, dollar cost averaging), sharing a card so others can arm the same habit in their own vault, a public page per agent showing its HCS log, more DEXes on hedera. |

## go to market

1. **start where the data is.** alter needs a swap history to find anything, so the first users are people who already trade on saucerswap. we reach them in the saucerswap and hashpack communities and the hedera discord.
2. **lead with the read only part.** "paste your account id, see your trading habit" needs no wallet connection and no money. it is the hook; arming a card is the second step.
3. **partner with saucerswap and hashpack.** a "run my habit" button on saucerswap's swap history, or a hashpack prompt after a few similar swaps, puts alter where the trades happen.
4. **show the audit trail.** every agent decision is a public HCS message. posting the hashscan links of real decisions is a better trust signal than any claim we can make.

## market feedback cycles

the plan, each one a loop of try, ask, change:

1. **testnet testers.** invite traders to try it, ask three questions after their first armed card (did the habit look like you? did the replay convince you? what stopped you?), change the extraction or onboarding, repeat.
2. **in app signals.** cards rejected after the replay, cards edited before arming, and asks declined all say where alter's guess was wrong. they are already in the database.
3. **mainnet cohort.** a small group on mainnet with low limits, interviewed after two weeks of real trades.

results go in [validation.md](validation.md).

## risks

- **regulation.** an agent that trades for people may count as a managed service in some places. the vault is owned by the user and the agent can only act inside the user's own limits, but we would get legal advice before mainnet.
- **thin habits.** many wallets will have too few trades for a habit. the read only page tells them so honestly ("0 habits found") instead of forcing one.
- **smart contract risk.** `AlterVault` has 27 tests over every revert path but no audit yet. mainnet waits for one.
- **no promise of profit.** alter repeats your own behaviour; it doesn't make it better. we say this everywhere and show no profit numbers.
