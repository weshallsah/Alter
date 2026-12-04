# Demo script: one unedited 3-minute take

Everything below happens on Hedera **testnet**. The price moves are made on purpose by `scripts/market-mover.ts` from a second account (0.0.11733146); say so in the recording.

You need two windows side by side: the dashboard (http://localhost:3000) and a terminal in the repo root.

## Before you record (not part of the take)

1. Start everything and wait until the dashboard header says "Agent running":

   ```sh
   docker compose up -d --build
   ```

2. Check the accounts. The market mover needs about **320 HBAR** for the two moves below; the agent needs a few HBAR for fees.

   ```sh
   pnpm --filter @alter/scripts check-env
   pnpm --filter @alter/scripts fund MARKET_MOVER 150     # only if it has less than 320 HBAR
   pnpm --filter @alter/scripts fund AGENT 20             # only if it has less than 5 HBAR
   ```

3. In the dashboard, set a clean starting state:
   - **Teach → Your cards:** click **Turn off** on every armed card.
   - **Teach → Charter:** Allowed tokens `0.0.1183558`, Banned tokens empty, Per trade `2`, Per day `10`, Max slippage `1`, any statement. Click **Save Charter**.
   - **Wallet:** the balance should be at least 10 HBAR. If not, type `20` and click **Deposit**.
   - **Activity and controls:** the agent is active (the button says **Pause**).
   - **Wallet → Agent spent today** should leave at least 1 HBAR of the daily cap. It resets at 00:00 UTC.

4. Copy these two card texts somewhere you can paste from:

   - Card A: `When SAUCE rises 0.3% within 1 minute, buy 1 HBAR of it. Wait at least 1 minute between trades.`
   - Card B: `If SAUCE rises 0.3% in 1 minute, buy 5 HBAR of it. At most once every 30 minutes.`

5. Type this in the terminal, but do not press Enter yet:

   ```sh
   pnpm --filter @alter/scripts market-mover 0.4
   ```

## The take

| Time | Do | Say / what appears |
|---|---|---|
| 0:00 | Show the dashboard. Point at the Wallet panel. | "This is Alter. The funds sit in a wallet contract on Hedera testnet. The agent has its own account and can only trade through that contract, inside the limits of my Charter: 2 HBAR per trade, 10 a day, SAUCE only." |
| 0:20 | **Teach a card.** Paste card A into "Describe the rule in plain language". Click **Compile**. | A sentence appears: "When SAUCE rises 0.3% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute." "An LLM turned my text into a rule. Code wrote this sentence from the rule, so I approve exactly what will run." |
| 0:35 | Click **Approve and arm**. | The card appears under "Your cards" as **Armed**. |
| 0:40 | Paste card B. Click **Compile**, then **Approve and arm**. | "A second card, but it wants 5 HBAR, above my 2 HBAR limit." |
| 0:55 | **Agent trades.** Press Enter in the terminal (market-mover 0.4). | "The testnet pool is quiet, so a second account I control now moves the price up 0.4% with a real swap. The agent does not know this is coming." |
| 1:15 | Watch **Activity → Decisions**. | Within about 15 seconds two entries appear. **Allowed**: card A traded 1 HBAR on its own. Click **Transaction** to show it on HashScan, and **HCS entry** to show the log entry. |
| 1:35 | **Above-limit approval.** Point at **Waiting for you**. | **Asked owner**: "Card B wanted 5 HBAR. The agent did not trade. It scheduled the trade on Hedera, and it only runs if I sign." Click **Approve**. After a few seconds: **Owner approved**, result SUCCESS. |
| 1:55 | **Banned-token refusal.** In the Charter, cut `0.0.1183558` from Allowed tokens, paste it into Banned tokens, click **Save Charter**. | "Now I ban SAUCE. Saving also removes it from the contract's allowlist." Wait for the green "Saved Charter version …" note. |
| 2:10 | In the terminal press ↑ and Enter (market-mover 0.4 again). | "Same price move as before." |
| 2:30 | Watch Decisions. | **Refused**: "Refused. SAUCE is on the Charter's banned list." "Same card, same market move. The agent refuses and names the rule." |
| 2:40 | **Pause.** Click **Pause** in Activity and controls. | The box changes to "The agent is paused". "Pause is on the contract. While it is on, the contract rejects every agent trade, whatever the agent process does." |
| 2:55 | Point at the HCS topic link in the Wallet panel. | "Every decision, including the refusal, is on this Hedera Consensus Service topic. It is a tamper-evident log, nothing more." |

Timing notes:

- Card A waits 1 minute between trades. Leave at least 60 seconds between the two market-mover runs (0:55 and 2:10 does that), or the second move will not fire the card.
- Each market-mover run takes about 10 seconds and the agent checks the pool every 5 seconds.
- If you want the pause refusal on screen too, wait a minute after 2:30, run market-mover 0.4 a third time (needs about 150 more HBAR) and the feed shows "Refused. The owner has paused the agent."

## After the take

```sh
pnpm --filter @alter/scripts market-mover -0.8     # sells the SAUCE back and returns the pool price
```

Then in the dashboard: click **Resume**, and put `0.0.1183558` back under Allowed tokens and save the Charter.

## The same run from the command line

Useful to check everything before recording. With the stack running:

```sh
A=http://127.0.0.1:3001
J='content-type: application/json'

# 1. Save the Charter (also pushes the limits to the wallet contract)
curl -s -X POST $A/charter -H "$J" -d '{"allowedTokens":["0.0.1183558"],"bannedTokens":[],"maxTradeAmount":2,"dailyCapAmount":10,"maxSlippageBps":100,"statement":"Small SAUCE buys. Ask me above 2 HBAR."}'

# 2. Compile a card; a missing size comes back as a question, not a guess
curl -s -X POST $A/cards/compile -H "$J" -d '{"text":"buy some SAUCE when it pumps 0.3% in a minute"}'
curl -s -X POST $A/cards/compile -H "$J" -d '{"text":"When SAUCE rises 0.3% within 1 minute, buy 1 HBAR of it. Wait at least 1 minute between trades."}'

# 3. Arm it: POST the "card" object from the answer above with "arm": true
curl -s -X POST $A/cards -H "$J" -d '{"sourceText":"When SAUCE rises 0.3% within 1 minute, buy 1 HBAR of it.","conditions":{"priceChangePct":0.3,"windowMin":1,"minMinutesSinceLastTrade":1,"maxExposurePct":100},"action":{"tokenOut":"0.0.1183558","sizeAmount":1},"arm":true}'

# 4. Move the market, then read what the agent decided
pnpm --filter @alter/scripts market-mover 0.4
curl -s "$A/decisions?limit=5"

# 5. Answer an ask
curl -s $A/approvals
curl -s -X POST $A/approvals/<approval id> -H "$J" -d '{"approved":true}'
```
