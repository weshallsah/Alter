# Demo: the pitch, beat by beat

One take, about 3 minutes, all live on Hedera testnet. Every beat proves one claim; nothing on screen is mocked.

**The line:** you already have a trading strategy. It's in your history. Alter finds it, proves it on the real price line, and runs it from a vault only you own, inside limits you set, with every decision written to Hedera.

| # | Beat | On screen | What it proves | Time |
|---|---|---|---|---|
| 0 | Hook | altrego.org landing, scroll the teardown, "Launch app" | the product in one picture | 0:00 |
| 1 | Connect | Connect wallet → HashPack → sign the message (exact text shown) | sign-in with your Hedera wallet, no gas, no email | 0:15 |
| 2 | Learn | Habits reads `0.0.11722872` → stages tick → the SAUCE card deals in: "In 16 trades over 28 minutes you bought SAUCE after it fell about 0.5% within 1 minute…" | the habit comes from real trades, linked to HashScan | 0:30 |
| 3 | Prove | open the card → price line draws, your buys and the card's fires → 16 matched · 0 extra · 4 missed; edit the dip, counts roll | the card would have done what you did; no profit claims | 0:50 |
| 4 | Arm | Arm → limits 1 HBAR per trade, 3 HBAR a day → vault deployed for you → allow SAUCE (HashPack signs, exact call shown) → deposit 5 HBAR (keeps SAUCE under the card's 50% stop through two buys, so beat 8 still fires) | your vault, your owner key; Alter's agent can only trade inside it | 1:10 |
| 5 | The agent acts | price dips (disclosed market-mover account) → within one tick the agent buys 1 HBAR of SAUCE from your vault → Activity: decision "allowed", HCS link | autonomous, but inside the Charter; every decision on HCS | 1:40 |
| 6 | It asks | Charter: per-trade limit to 0.5 HBAR (wallet signs) → next dip → Approvals badge → hold to sign → it trades → Log "Asked, you signed" | above your limit it can't act alone; it proposes a scheduled tx only you can release | 2:00 |
| 7 | Talk to it | Chat: "why did you buy at 3:04?" → answer with HCS sources; "pause my vault" → review tray with the exact `setPaused` call → HashPack signs; then "resume it" | plain-language control, the model never signs | 2:30 |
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
| Market mover | 0.0.11733146 (spare: 0.0.11744703) |
| HCS topic | 0.0.11744683 |
| Sample history | 0.0.11722872 |

## Run log

### 2026-12-05, recorded take (dev signer as 0.0.11745312, videos in `apps/web/out/demo/`)
- 1 Connect: signed message "Sign in to Alter / account / nonce", no gas.
- 4 Arm: vault 0.0.11745584 deployed by the agent (`0.0.7314364-1796474566-591491853`, 2.13 HBAR); allow SAUCE `0.0.11745312@1796474578.645310340` (1.45 HBAR); deposit 2 HBAR `0.0.11745312@1796474831.653343013`. The arm tray goes straight from allow to fund; the take's deposit was signed from Wallet.
- 7 Chat: "Why didn't the SAUCE card buy the last dip?" answered from real data (no decisions yet); "Pause the SAUCE card" and "Turn the SAUCE card back on" are card changes in Alter only: no wallet signature.
- 5 Agent acts: dip `0.0.11733146@1796475459.432775782` (-0.50%) → allowed, swap `0.0.11744667@1796475472.658759674`, HCS #8.
- 8 Take it back (run before 6, see below): revoke `0.0.11745312@1796475548.799442731` → dip `0.0.11733146@1796475569.124704186` → the Charter allowed it, the vault reverted it (NotAgent), HCS #9, shown as refused, "Blocked by your vault"; key handed back `0.0.11745312@1796475596.832123689`.
- 6 It asks: per-trade limit 0.5 `0.0.11745312@1796475807.321693870` → dip `0.0.11733146@1796475835.152805537` → asked, schedule 0.0.11745863, HCS #13 → hold to sign `0.0.11745312@1796475855.401196022` → executed, "You signed", HCS #14.
- Order note: the card stops at 50% SAUCE in the vault. After beat 6 the vault is all SAUCE, so a dip after revoke would not fire the card at all. Do 8 before 6, or deposit enough HBAR to keep SAUCE under half.
- A -0.5% dip on the SAUCE V1 pool (76k HBAR) needs about 10.7k SAUCE; the buy back costs about 190 HBAR. Wait more than a minute after a buy back before the next dip.
- After the take: owner 1.36 HBAR; vault 0 HBAR + 111.5 SAUCE, per-trade limit 0.5, agent key restored, card armed but over its 50% exposure stop until HBAR is deposited.
