# Run the demo by hand (Base Sepolia)

tAAPL, tNVDA and tTSLA are test tokens, not real stocks. Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S. Alter gives no investment advice.

## 0. What you need

- Docker with Compose, Node 22.10+, pnpm.
- A browser wallet on Base Sepolia (chain id 84532). It is the owner. There is no static owner key.
- `.env` made from `.env.example`, with the agent, deployer and market-mover keys and addresses. Each wallet needs a little Base Sepolia ETH (a Base Sepolia faucet is enough).

## 1. Check the configuration

Read-only, sends nothing, never prints a key:

```sh
pnpm --filter @alter/scripts check-env     # variables set, balances, each key matches its address
pnpm --filter @alter/scripts base-smoke    # router, WETH and the deployed tokens answer on chain
```

## 2. Deploy test tokens and pools (once)

The tokens and pools in `docs/base/deployed.json` are already deployed. To deploy a fresh set:

```sh
cd scripts
pnpm exec tsx base-deploy.ts                                   # prints the plan and a plan hash, sends nothing
ALTER_PLAN_HASH=<hash> pnpm exec tsx base-deploy.ts --execute   # sends it (deployer key, spends test ETH)
```

Optional source verification on Basescan: `pnpm exec tsx base-verify.ts` (needs `BASESCAN_API_KEY`).

## 3. Start the stack

```sh
docker compose up --build
```

App: http://localhost:3000. API health: http://localhost:3001/health.

## 4. Walk through as the owner

1. Open the app, connect your wallet, accept the switch to Base Sepolia and sign the sign-in message.
2. **Habits**: read a history, open a card, check the replay (matched, extra, missed).
3. **Arm a card.** The dashboard shows "Deploy your vault" when you have none. Deploy it, allow the stock and deposit a little ETH, each signed in your wallet. Demo limits: 0.0002 ETH per trade, 0.002 ETH a day.
4. **Move a pool price** (staged, and disclosed as such):
   ```sh
   cd scripts && pnpm exec tsx market-mover.ts -1 tAAPL     # about 1% down; add --dry-run to preview
   ```
5. **Dashboard**: the agent buys inside the limits, with a Basescan link on each trade.
6. Set the per-trade limit below the card size and move the price again. The trade waits in **Approvals** for 30 minutes. Approve it in your wallet (`ownerSwap` or `ownerSell`).
7. Try a sell card: the agent calls `sell()`, held to the same limits.
8. **Chat**: ask "why did you buy?", then "what am I doing wrong?" for the coach.
9. Revoke the agent from the wallet page. The next match is refused and logged.

## 5. Scripted run (optional)

`scripts/base-smoke-run.ts` runs the whole flow with a throwaway in-memory owner against the running stack:

```sh
cd scripts
pnpm exec tsx base-smoke-run.ts                                            # plan and hash, sends nothing
ALTER_ENV=dev ALTER_PLAN_HASH=<hash> pnpm exec tsx base-smoke-run.ts --execute
```

The result is written to `docs/base/smoke-run.json`.

## 6. Check results

- Decisions: the Activity and Log pages (the append-only `decisions` table).
- On chain: `Swapped` / `Sold` events on your vault at `https://sepolia.basescan.org/address/<vault>`.

## Cleanup

From the wallet page: withdraw the vault's ETH to your wallet, revoke the agent, and pause the vault.
