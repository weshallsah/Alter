# Rehearsal on vault 0.0.11740560 (2026-12-05)

The demo flow walked live against the rebuilt stack, Hedera testnet. Every transaction was approved by the owner before it was sent. **Result: stopped at step 5 because of an unexpected result. Steps 6 to 10 were not run.**

## Preflight

- Rebuild: `docker compose up --build -d`. `migrate` exited 0 ("migrations applied"); postgres and api healthy; worker ticking (configured, Charter present); web 200; `cards.evidence` column present.
- Mirror node `https://testnet.mirrornode.hedera.com` (node 0.0.3, address book 0.0.102); `.env` HEDERA_NETWORK=testnet.
- Balances before step 5 (mirror node): market mover 0.0.11733146 220.74 HBAR, 25,123.04 SAUCE; agent 0.0.11733148 8.93 HBAR; vault 9.5 HBAR, 307.44 SAUCE. The step-4 agent swap cost 0.33 HBAR in fees. Note: these checks were made after steps 1 to 4, not before step 1.

## Steps

| # | Step | Result | Transactions |
|---|---|---|---|
| 1 | Set policy: SAUCE allowed, 2 HBAR per trade, 10 HBAR daily cap, 1% slippage | PASS. Charter v17 (hash `562ffae5…`). The vault already matched, so no vault transaction (`onChain: []`). Charter hash on HCS as #54. | HCS #54 (agent) |
| 2 | Arm the history-learned habit | PASS. Card b4ee44a6 armed: "When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute and only while SAUCE is under 50% of the wallet." Evidence stored: 16 supporting trades, 2026-12-04 21:34:54 to 22:02:57 UTC, backtest 16 fired, 16 matched, 0 extra, 4 missed. | none |
| 3 | Chat card, small size, confirmed | PASS. Text "When SAUCE falls 0.5% within 1 minute, buy 0.5 HBAR of it. Wait 1 minute between trades." compiled to −0.5% / 1 min / 0.5 HBAR / 1 min wait, with one assumption shown ("no exposure limit"). Confirmed: card 9f0382e8 armed, habit card b4ee44a6 paused. | none |
| 4 | In-cap swap | PASS. Mover −0.65%; chat card fired; verdict allow; agent `swap()` 0.5 HBAR → SAUCE, SUCCESS; HCS #55; mover +0.65%. | mover https://hashscan.io/testnet/transaction/0.0.11733146@1796465373.623025325 · agent https://hashscan.io/testnet/transaction/0.0.11733148@1796465380.700370757 · mover https://hashscan.io/testnet/transaction/0.0.11733146@1796465394.470863088 · HCS #55 |
| 5 | Over-cap ask and approval | **STOPPED, unexpected.** Re-arming the habit with −0.64% and 3 HBAR created card 2c26d38e (armed), but the chat card 9f0382e8 **stayed armed**. Two cards were armed for SAUCE, so the −0.8% move was not made. Both cards were then paused (database only, no transaction). No decision fired while both were armed (last decision is still #35). | none |
| 6–10 | Metrics and evidence, Revoke, rejected swap and backoff, set the agent back, trade again | Not run. | none |

## What broke

- **One-armed-card-per-token is enforced one way only.** Confirming a chat card (`POST /cards`) pauses every armed card for the token. Arming a habit (`POST /habits/arm`, `saveDecision` in `apps/api/src/routes/habits.ts`) pauses only earlier *habit* cards (`isNotNull(cards.habit)`), so an armed chat card keeps running beside it. Not fixed.

## Other observations (not failures)

- The edited habit card's stored backtest is 0 fired, 0 matched, 20 missed: correct for a −0.64% trigger against a history of drops of about 0.5%. It shows the backtest is of the card as armed, not the draft.

## State at the stop

- Cards: none armed (habit b4ee44a6 paused, habit 2c26d38e paused at −0.64% / 3 HBAR, chat 9f0382e8 paused).
- Agent: 0.0.11733148 (not revoked). Vault not paused. Charter v17.
- Vault balance (mirror node, consensus 1796465391.869085104): **9.5 HBAR, 307.43943 SAUCE**. Agent spend today: 2.5 of 10 HBAR.
