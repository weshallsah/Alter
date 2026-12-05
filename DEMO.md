# demo

the recorded demo is https://youtu.be/HTQevTmA6UE. everything in it is a real testnet transaction on the live app, https://app.altrego.org.

two things are staged, and the video says so. the demo owner's history was seeded with real testnet swaps, each with the memo `alter:seeded-demo-data`, and the app marks habits built on them. the price dips are made by a second account we control with `scripts/market-mover.ts`. the agent isn't told when that runs, it only sees the price move.

## try it yourself

1. open https://app.altrego.org and connect hashpack on testnet.
2. habits shows what alter found in your trades. a new wallet has none, so paste another account in the account chip to read its habits, or make your own card.
3. arm a card. the first time, alter walks you through deploying your vault, allowing the token and depositing a little HBAR.
4. wait for the market to move, or move it yourself if you run the stack locally (below). the dashboard shows the agent's trade as it happens.
5. set the per trade limit below the card's size and move the price again. this time the trade waits in approvals as a scheduled transaction until you approve it in hashpack.
6. open chat and ask "why did you buy?". the answer cites the decision log. ask it to deposit, withdraw or change a limit and the step opens right there.

## staging a dip

with the stack running locally and the market mover funded (see "run it" in the readme):

```sh
pnpm --filter @alter/scripts market-mover -0.7    # pool down about 0.7%, one real swap
pnpm --filter @alter/scripts market-mover 0.7     # puts it back
```

leave about 70 seconds between two moves, the agent checks the pool every 5 seconds and a card waits between its own trades. approve a scheduled trade quickly, its minimum output is fixed at the price the agent saw, so if the price bounces back first the swap reverts and nothing trades.

## the whole run from the command line

```sh
pnpm --filter @alter/scripts gate-run
```

it runs the flow against the local stack with real testnet transactions (history, habits, replay, arm, a real swap, a scheduled trade signed by the owner, a banned token refusal), prints pass or fail per step with links, puts the price and the charter back, and appends the result to `docs/gate_run.md`.

to read any other account's habits, read only:

```sh
pnpm --filter @alter/chain exec tsx src/history-cli.ts 0.0.2007985 mainnet    # 124 swaps, 0 habits, nothing is forced
```

## seeding a fresh account

```sh
pnpm --filter @alter/scripts seed-history
```

it makes real testnet swaps that show one habit, about 35 minutes. every swap carries the memo `alter:seeded-demo-data`. the run behind the demo owner is in `docs/seed_run.md`.
