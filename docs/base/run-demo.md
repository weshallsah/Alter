# How to repeat the demo by hand (Base Sepolia)

Status: draft. Script names are taken loosely from `scripts/package.json` and the files in `scripts/` on 2026-12-12; another agent is changing `scripts/`, so every command is marked **TODO-verify**. Steps that need funding are placeholders to be written by the lead. Nothing here has been run.

Remember: tAAPL, tNVDA and tTSLA are test tokens, not real stocks. Tokenized stocks are only for eligible people outside the United States. Alter gives no investment advice.

## 0. What you need

- Docker with Compose, node 22.10+, pnpm.
- A browser wallet (MetaMask or Coinbase Wallet) set to Base Sepolia (chain id 84532). It is the owner. There is no static owner key.
- Static keys, in `.env.base` (git ignored, never print it): agent, deployer of test stocks and pools, market mover. Each needs a little Base Sepolia ETH.
- `.env` with `V2_ROUTER`, `WETH`, `BASE_RPC_URL` (see README and `packages/chain/src/env.ts`).

## 1. Check the configuration

- Read-only check against the network, no key read: `pnpm --filter @alter/scripts exec tsx base-smoke.ts` (TODO-verify; the header of `scripts/base-smoke.ts` gives this command).
- Env check (TODO-verify; `check-env` exists in `scripts/package.json` but the handover says it still assumes `OWNER_KEY`).

## 2. Fund the wallets

TODO (lead): fund deployer, agent and market-mover addresses from a Base Sepolia faucet. Placeholder:

```sh
# TODO(lead): funding commands, amounts and faucet
```

## 3. Deploy test tokens and pools

`scripts/base-deploy.ts` prints a plan and a plan hash and sends nothing without `--execute`. Per its header, `--execute` needs `ALTER_PLAN_HASH=<hash the plan printed>` (TODO-verify; the handover says the script still assumes an owner key and a server-deployed vault and is being changed).

```sh
pnpm --filter @alter/scripts exec tsx base-deploy.ts            # dry run, prints the plan (TODO-verify)
# TODO(lead): the --execute command, spends ETH
```

Optional source verification on Basescan: `scripts/base-verify.ts` (needs `BASESCAN_API_KEY`) (TODO-verify).

## 4. Start the stack

```sh
cp .env.example .env     # then fill in the Base variables, see README (TODO-verify .env.example is Base-ready)
docker compose up --build
```

App: http://localhost:3000, api health: http://localhost:3001/health.

## 5. Walk through as the owner

1. Open the app, connect the injected wallet, accept the switch to Base Sepolia (84532), sign the sign-in message.
2. Habits: read a history, open a card, check the replay (matched, extra, missed).
3. Arm a card. Create the vault from your wallet, allow the token, deposit a small amount. Demo limits: per trade 0.0002 ETH, daily cap 0.002 ETH, deposit 0.005 ETH. TODO(lead): exact owner steps once the wallet-signed vault creation exists (handover: not started).
4. Move the price of a test pool (market mover, disclosed as staged). TODO(lead): command, spends ETH. There is no confirmed command yet; the old `market-mover` script was Hedera-era and does not build.
5. Watch the dashboard: the agent buys inside the limits. Basescan links on each trade.
6. Set the per-trade limit below the card size and move the price again. The trade waits in approvals (30 minute life). Approve it in your wallet (`ownerSwap` or `ownerSell`).
7. Try a sell card: the agent calls `sell()`, held to the same limits.
8. Chat: ask "why did you buy?"; ask it to pause the vault and sign the change in the wallet.
9. Revoke the agent from the wallet page; the next dip is refused and logged.

## 6. Check results

- Decisions: the Activity and Log pages (`decisions` table, append only).
- On chain: `Swapped` / `Sold` events on the vault at https://sepolia.basescan.org/address/<vault>.
- Tests: see the README, "tests and builds".

## Cleanup

TODO(lead): withdraw ETH from the vault to your wallet, revoke the agent, pause the vault.
