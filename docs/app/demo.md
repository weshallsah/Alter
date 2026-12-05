# Demo: the pitch, beat by beat

One take, about 3 minutes, all live on Hedera testnet. Every beat proves one claim; nothing on screen is mocked.

**The line:** you already have a trading strategy. It's in your history. Alter finds it, proves it on the real price line, and runs it from a vault only you own, inside limits you set, with every decision written to Hedera.

| # | Beat | On screen | What it proves | Time |
|---|---|---|---|---|
| 0 | Hook | altrego.org landing, scroll the teardown, "Launch app" | the product in one picture | 0:00 |
| 1 | Connect | Connect wallet → HashPack → sign the message (exact text shown) | sign-in with your Hedera wallet, no gas, no email | 0:15 |
| 2 | Learn | Habits reads `0.0.11722872` → stages tick → the SAUCE card deals in: "In 16 trades over 28 minutes you bought SAUCE after it fell about 0.5% within 1 minute…" | the habit comes from real trades, linked to HashScan | 0:30 |
| 3 | Prove | open the card → price line draws, your buys and the card's fires → 16 matched · 0 extra · 4 missed; edit the dip, counts roll | the card would have done what you did; no profit claims | 0:50 |
| 4 | Arm | Arm → limits 1 HBAR per trade, 3 HBAR a day → vault deployed for you → allow SAUCE (HashPack signs, exact call shown) → deposit 2 HBAR | your vault, your owner key; Alter's agent can only trade inside it | 1:10 |
| 5 | The agent acts | price dips (disclosed market-mover account) → within one tick the agent buys 1 HBAR of SAUCE from your vault → Activity: decision "allowed", HCS link | autonomous, but inside the Charter; every decision on HCS | 1:40 |
| 6 | It asks | Charter: per-trade limit to 0.5 HBAR (wallet signs) → next dip → Approvals badge → hold to sign → it trades → Log "Asked, you signed" | above your limit it can't act alone; it proposes a scheduled tx only you can release | 2:00 |
| 7 | Talk to it | Chat: "why did you buy at 3:04?" → answer with HCS sources; "pause the SAUCE card" → review tray → HashPack signs | plain-language control, the model never signs | 2:30 |
| 8 | Take it back | Wallet → hold "Revoke agent" → agent key zeroed → next dip: refused, logged | you can always take the key back, on chain | 2:50 |
| 9 | Close | Activity: heartbeat, decisions, network totals | it's running for everyone, now | 3:00 |

## Numbers to say (measured on testnet, 2026-12-05)
- Vault deploy: 1.11M gas, 2.1 HBAR, paid by Alter's agent, not the user.
- Allowing a token: 756k gas (Hedera token association), about 1.4 HBAR, paid by the user once per token.
- Deposit / withdraw / pause: about 0.04–0.06 HBAR each.
- Every decision (allowed, asked, refused) is an HCS message on topic 0.0.11744683.

## Honesty lines
- The price dip is made by a second, disclosed account (`market-mover`); the agent doesn't know when it runs.
- The sample account's history was made by Alter's seed script on testnet; the UI says so.
- Testnet only; Alter never signs on mainnet.

## Accounts
| Role | Account |
|---|---|
| Demo owner (HashPack, ED25519) | 0.0.11745312 |
| Agent | 0.0.11744667 |
| Market mover | 0.0.11744703 |
| HCS topic | 0.0.11744683 |
| Sample history | 0.0.11722872 |
