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

---

# Resumed after the fix (2026-12-05, from step 5)

The fix `4832d91` puts the one-armed-card-per-token rule in one shared function (`apps/api/src/card-arming.ts`), used by habit arming, chat-card confirm and re-arm. The api container was rebuilt (healthy; its built code contains `card-arming.js`, and both routes call `pauseOtherArmedCards`). **Result: stopped at step 10 because of an unexpected result.**

| # | Step | Result | Transactions |
|---|---|---|---|
| check | Exactly one card armed for SAUCE before step 5 | PASS. Re-armed habit card 2c26d38e (−0.64%, 3 HBAR); the database showed it as the only armed SAUCE card, chat card 9f0382e8 paused. Exposure 36.8%, under the 50% stop. | none |
| 5 | Over-cap ask and approval | PASS. Mover −0.8%; verdict ask (per_trade_limit), 3 HBAR; schedule 0.0.11743775 created by the agent, payer the owner; mirror node showed it not executed; owner signed **before** the mover bought back; it ran: ownerSwap 3 HBAR → SAUCE, SUCCESS. HCS #56 (ask), #57 (approval). | mover https://hashscan.io/testnet/transaction/0.0.11733146@1796466104.036511423 · agent ScheduleCreate 0.0.11733148@1796466112.493098833 · owner ScheduleSign 0.0.11722872@1796466120.129919849, executed 1796466130.469009787 · https://hashscan.io/testnet/schedule/0.0.11743775 · mover https://hashscan.io/testnet/transaction/0.0.11733146@1796466130.935543589 |
| 6 | Metrics and evidence | PASS. 2c26d38e: fires 1, asked 1, approved 1, evidence recorded (16 trades, backtest of the card as armed: 0 fired, 20 missed). 9f0382e8 (chat): fires 1, allowed 1, no evidence. b4ee44a6: fires 0, evidence 16 trades, backtest 16 matched / 0 extra / 4 missed. Same data through the web proxy `/api/cards`. | none |
| 7 | Revoke | PASS. Owner setAgent(0x0000000000000000000000000000000000000000), SUCCESS; the chain shows no agent; vault not paused. | owner https://hashscan.io/testnet/transaction/0.0.11722872@1796466173.316507775 |
| 8 | Agent's next swap rejected on-chain; backoff applies | PASS. Chat card re-armed (only armed SAUCE card). Mover −0.65%; evaluate() allowed 0.5 HBAR; the contract rejected it: `NotAgent()`, CONTRACT_REVERT_EXECUTED (decision 38, HCS #58). Mover +0.65%. A second −0.65% at +70 s (after the 1-minute cooldown, inside the 2-minute backoff): no decision between +70 s and +115 s. | mover 0.0.11733146@1796466221.252745614 · agent (reverted) https://hashscan.io/testnet/transaction/0.0.11733148@1796466223.856214404 · mover 0.0.11733146@1796466240.045748945 · mover 0.0.11733146@1796466302.943263416 · mover 0.0.11733146@1796466348.457222054 |
| 8b | **Unplanned** | The restore of the second dip landed at +118 s; the worker reads the pool through the mirror node, which lags a few seconds, so when the backoff ended at +120 s it still saw the drop. The card fired again while the agent was still revoked: allow, then `NotAgent()` on-chain (decision 39, HCS #59). No funds moved; the agent paid gas. This transaction was not in the approved plan. The streak became 2, so the backoff became 4 minutes (until 10:29:50 UTC). | agent (reverted) https://hashscan.io/testnet/transaction/0.0.11733148@1796466345.545910620 |
| 9 | Set the agent back | PASS. Mirror node: account 0.0.11733148 (ECDSA) has EVM address 0xe7c2ba03432c3a472a6cea669cf8edc2505c468d; the reverse lookup of that address gives 0.0.11733148; the vault's deployment AgentChanged event set the same address. Owner setAgent(0xe7c2ba03432c3a472a6cea669cf8edc2505c468d), SUCCESS; the chain shows agent 0.0.11733148, the worker's account. | owner https://hashscan.io/testnet/transaction/0.0.11722872@1796466382.044121958 |
| 10 | Trade again | **STOPPED, unexpected.** Mover −0.65% at 10:26:52; no decision within 90 s; mover +0.65%. Cause: the 4-minute backoff from 8b was still running (until 10:29:50), so the card stayed quiet as designed. Not retried. | mover 0.0.11733146@1796466412.214199936 · mover 0.0.11733146@1796466521.621344396 |

## What broke

- Nothing in the code, as far as this run shows: the fix held (one armed SAUCE card at every step), and the backoff did what it is meant to do in 8 and 10.
- **The rehearsal's own timing** caused 8b: the backoff check ended its dip too close to the end of the backoff, given the mirror node's lag. One unplanned reverted agent transaction (gas only) and one unplanned HCS entry (#59).
- Step 10 was not completed: a successful agent swap after setting the agent back has **not** been shown.

## Not done (condition 5)

- The habit card's values were not restored. Card b4ee44a6 still holds the original values (−0.4%, 1 HBAR), and 2c26d38e holds the edited ones (−0.64%, 3 HBAR).

## State at the stop

- Cards: none armed (b4ee44a6, 2c26d38e and 9f0382e8 paused; 9f0382e8 paused by hand after the stop, database only).
- Agent: 0.0.11733148 (set). Vault not paused. Charter v17. Agent spend today: 2.5 of 10 HBAR.
- Vault balance (mirror node, after the last change at 1796466130.469009787): **6.5 HBAR, 475.361304 SAUCE**. Agent account: 6.597 HBAR.

---

# Step 10 re-run and condition 5 (2026-12-05, 11:54 UTC)

Approved by the owner after the stop above. The 4-minute backoff had ended about 85 minutes earlier. **Result: PASS. The rehearsal is complete.**

| # | Step | Result | Transactions |
|---|---|---|---|
| 10 | Trade again | PASS. Chat card 9f0382e8 re-armed (the database showed it as the only armed card). Mover −0.65%; verdict allow; agent `swap()` 0.5 HBAR → SAUCE, **SUCCESS** (decision 40, HCS #60). Mover +0.65%. | mover https://hashscan.io/testnet/transaction/0.0.11733146@1796471659.348666014 · agent https://hashscan.io/testnet/transaction/0.0.11733148@1796471661.304004001 · mover https://hashscan.io/testnet/transaction/0.0.11733146@1796471676.968533469 · HCS #60 |
| cond. 5 | Restore the habit card and leave everything paused | PASS (database only). Chat card 9f0382e8 paused. Habit card b4ee44a6 (−0.4%, 1 HBAR, matching its evidence) re-armed, then paused, so the Habits panel shows it as the current card. Armed cards: 0. | none |

## Final state

- Cards: none armed. Habit card b4ee44a6 is current at −0.4% / 1 HBAR (paused). 2c26d38e (−0.64% / 3 HBAR) and chat card 9f0382e8 paused.
- Agent: 0.0.11733148 (set, the worker's account). Vault not paused. Charter v17. Agent spend today: 3 of 10 HBAR.
- Vault balance (mirror node, consensus 1796471673.496943104): **6 HBAR, 503.28969 SAUCE**. Agent account: 6.26004003 HBAR.
