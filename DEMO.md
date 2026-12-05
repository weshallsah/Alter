# Demo script: one unedited take, about 3 minutes

Everything happens on Hedera **testnet**. Say two things in the recording, in these words or your own:

- "This wallet's history was seeded: a script made about 20 real testnet swaps to stage it. The dashboard marks them."
- "The price moves you will see are made on purpose by a second account I control."

You need two windows side by side: the dashboard (http://localhost:3000) and a terminal in the repo root.

## Before you record (not part of the take)

0. Turn on demo mode. The owner's history is seeded demo data, which the app hides unless demo mode is on: without it Habits finds 0 habits, arming fails, and `gate all` (gate G) and `gate-run` stop with a message. Add this line to `.env`:

   ```sh
   ALTER_DEMO=1
   ```

   If the stack is already running, restart it so the api and worker read it. The dashboard header then shows a **Demo data** badge; check it is there before you record.

1. Start everything and wait until the header says "Agent running":

   ```sh
   docker compose up -d --build
   ```

2. Check the read-only gates. All lines should say PASS:

   ```sh
   pnpm --filter @alter/scripts gate all
   ```

3. Check balances. The market mover needs about **20,000 SAUCE** to make the two drops and about **50 HBAR** for fees (it gets the HBAR to buy back from its own sale); the wallet needs at least 6 HBAR.

   ```sh
   pnpm --filter @alter/scripts check-env
   pnpm --filter @alter/scripts market-mover 0.4      # only if the mover is short of SAUCE: buys some, moves the price up
   ```

   If you ran that last command, wait two minutes before recording so the move is outside every card's window.

4. In the dashboard, set a clean start:
   - **Habits:** no card is armed (Pause any that is). The panel shows "1 habit found" with the "Seeded demo data" badge.
   - **Wallet, Edit limits (Charter):** Allowed tokens `0.0.1183558`, Banned tokens empty, Per trade `2`, Per day `10`, Max slippage `1`. Save.
   - **Wallet:** "Agent spent today" leaves at least 2 HBAR of the daily cap (it resets at 00:00 UTC).
   - **Activity:** the agent is active (the button says Pause).

5. Type this in the terminal, but do not press Enter:

   ```sh
   pnpm --filter @alter/scripts market-mover -0.6
   ```

## The take

| Time | Do | Say / what appears |
|---|---|---|
| 0:00 | Show the dashboard, Habits panel. | "Every trading agent asks you to write rules. Alter reads how I actually trade. This is my SaucerSwap history, read from the Hedera mirror node." |
| 0:15 | **Learn.** Point at "1 habit found" and the sentence. Open **Evidence**. Click one HashScan link. | "Code, not a model, found a habit: 16 times I bought SAUCE within a minute of a drop of about half a percent, 1 HBAR each time. Every trade behind it is a real transaction. This history was seeded for the demo, and the page says so." |
| 0:40 | **Prove.** Point at "What this card would have done" and the side-by-side table. | "Before I arm anything, Alter replays the card over the same period. It would have fired 16 times, each time just before one of my 16 dip buys, and not for the 4 buys I made with no drop before them. The card was fitted to this history, so this shows it is consistent with me, not that it predicts anything." |
| 1:00 | **Propose.** Click **Arm**. | "I can edit any number or reject it. I arm it. The card now carries a hash of those evidence trades." |
| 1:10 | **Act.** Press Enter in the terminal (market-mover -0.6). | "A second account I control now drops the price 0.6% with a real swap. The agent is not told." |
| 1:30 | Watch **Activity**. Click **Transaction**, then **HCS entry**. | **Allowed**: "The agent bought 1 HBAR of SAUCE through my wallet contract, inside my limits. The log entry on Hedera Consensus Service includes the evidence hash, so the decision is tied to the trades it learned from." |
| 1:50 | **Ask.** In Habits click **Edit**, set Size to `3` and Trigger to `-0.7`, click **Arm**. | "Now the same habit, but 3 HBAR, above my 2 HBAR limit." (At least 70 seconds must have passed since the first drop.) |
| 2:10 | Terminal: `pnpm --filter @alter/scripts market-mover -0.9`. | "A bigger drop." |
| 2:30 | **Activity, Waiting for you.** Click the schedule link, then **Approve** straight away. | **Asked owner**: "The agent did not trade. It created a Hedera scheduled transaction. It runs only when I sign, here or in any Hedera wallet." After a few seconds: **Owner approved**, SUCCESS. |
| 2:50 | Point at a **Refused** entry in the feed (it is from the earlier gate run; say so). | "And when a trade breaks my Charter, the agent refuses and names the rule. Every decision, including refusals, is on HCS." |

Timing notes:

- The armed card looks back **1 minute** and waits **1 minute** between trades. Leave at least 70 seconds between two price moves, or the second one will not read as a fresh drop.
- A market-mover run takes about 10 seconds; the agent checks the pool every 5 seconds.
- **Approve promptly.** The scheduled trade fixes its smallest acceptable output at the price the agent saw. If you return the price first and then sign, the swap can revert.
- To sign on a phone: import the owner's testnet key into a Hedera wallet, open the schedule from the "Waiting for you" link, and sign there. The worker reads the schedule's state from Hedera and the dashboard shows "Owner approved" within a few seconds. This path was not rehearsed in this build; the Approve button was.

## After the take

```sh
pnpm --filter @alter/scripts market-mover 0.9      # returns the pool price
```

Then pause the card in Habits and restore the Charter if you changed it.

## The same run from the command line

```sh
pnpm --filter @alter/scripts gate-run
```

It needs `ALTER_DEMO=1` in `.env` and in the running API (step 0), and stops before sending anything if either is missing. It does all of the above against the running stack with real testnet transactions (history, habits, replay, arm, a real swap, a scheduled transaction signed by the owner, a banned-token refusal), prints PASS or FAIL per step with links, restores the Charter and the price, and appends the result to [docs/gate_run.md](docs/gate_run.md).

To look at any other account, read only:

```sh
curl -s "http://127.0.0.1:3001/habits?account=0.0.2007985&network=mainnet"      # 124 swaps, 0 habits: nothing is forced
pnpm --filter @alter/chain exec tsx src/history-cli.ts 0.0.2007985 mainnet
```

## Seeding a history on a fresh account

```sh
pnpm --filter @alter/scripts seed-history          # 16 dip rounds, 1 HBAR per buy, 4 buys with no drop; about 35 minutes
```

It needs `ALTER_DEMO=1` (step 0). Every owner swap it makes carries the memo `alter:seeded-demo-data`. The run that seeded this repo's owner account is listed in [docs/seed_run.md](docs/seed_run.md).
