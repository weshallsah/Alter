# Spec: the Alter app

Each line is an acceptance criterion a test or a recorded walkthrough can check. "You" is the visitor.

## A. Arrive and connect
- A1. Opening the app shows the top bar, the map rail and the Habits place in light mode, with no layout shift while data loads (skeletons hold the final geometry).
- A2. Without a wallet you can type any Hedera account ID (testnet or mainnet) and run Learn and Prove on it read-only.
- A3. "Connect wallet" opens a tray that grows from the button and offers HashPack and other WalletConnect Hedera wallets; on approval the tray closes and the account chip shows your account ID.
- A4. Disconnecting returns to read-only mode without a reload; a reload keeps you connected.
- A5. The theme icon switches light and dark with a 0.25s crossfade; light is the default; the choice persists.

## B. Learn (Habits place)
- B1. With an account set, Alter reads its SaucerSwap history and shows a progress state inside the place, then deals the habit cards in.
- B2. Each card states the habit in one sentence with its numbers (token, dip, window, size, how often) and links its evidence trades to HashScan.
- B3. An account with no habit shows "0 habits found" with the reason, never a forced card.
- B4. You can open a card, edit its numbers (trigger dip, size, wait) in a tray with inline validation in a reserved line, and save.
- B5. You can reject a card; it leaves the list with an exit animation and can be restored from "Rejected".

## C. Prove
- C1. Opening a card shows the replay: the real price line for the period, your real buys, and the card's fires, drawn in order.
- C2. The counts matched, extra and missed are shown and match the api's replay result exactly.
- C3. Editing a card's numbers re-runs the replay and the counts morph to the new values.
- C4. No profit or loss figure appears anywhere.

## D. Arm (needs a connected wallet)
- D1. "Arm card" on a card with no vault yet opens a tray sequence: explain → set Charter limits (per-trade limit, daily cap, allowed tokens) → deploy your vault (wallet signs) → fund it (wallet signs a deposit) → armed.
- D2. Each step's tray has a different height; the header icon is ✕ on step one and ← after; the primary label morphs between steps.
- D3. After deploy, the vault ID is shown with a HashScan link; the card shows "Armed" and the agent starts watching it.
- D4. A second card arms in one step (vault already exists).
- D5. Every wallet signature request shows, before signing, the exact values being signed.

## E. Ask (Approvals place)
- E1. A trade above your per-trade limit appears as a scheduled transaction with token, amount, the habit that fired, and the expiry.
- E2. Holding "Hold to sign" fills the pill; on release at full, your wallet signs the ScheduleSign; on success the item flies to the Log as "Asked, you signed".
- E3. "Reject" lets it expire (or deletes it if the api supports it) and logs it.
- E4. The Approvals part in the rail shows a count badge only when something is waiting.

## F. Log
- F1. Every decision for your vault from the HCS topic is listed newest first: allowed, asked, refused, with the rule named for refusals and a HashScan link to the message.
- F2. New decisions appear without a reload (polling every few seconds is fine) and slide in at the top.

## G. Wallet and Charter
- G1. Wallet shows the vault balance large, today's spend against the daily cap, deposit and withdraw (wallet signs).
- G2. Charter shows the limits, allowed and banned tokens, max slippage; each edit is a tray and a wallet-signed contract call.
- G3. Pause stops the agent (setPaused) and the whole app shows a calm paused state; resume restores it.
- G4. Revoke agent (setAgent to zero) needs a hold-to-confirm and shows the result in the Log.

## I. Chat (needs a connected wallet)
- I1. The Chat place is a conversation with Alter: composer pinned at the bottom, answers stream in, first visit shows three starter prompts drawn from your real cards (or, with no cards, from teaching one).
- I2. Teach: "buy SAUCE when it drops 8% in a day, 2 HBAR, at most twice a week" becomes a card preview inline (the same card component as Habits) with the model's assumptions listed; anything missing is asked back in one question; "Arm card" opens the normal Arm tray. Nothing is saved until you confirm.
- I3. Ask: "why didn't you buy yesterday's dip?" is answered only from your real decisions, charter, cards and replay; every number in the answer links to its source (decision → HashScan HCS message, card → the card). When the data doesn't answer it, Alter says so.
- I4. Command: "pause the SAUCE card", "raise my daily cap to 5 HBAR", "withdraw 2 HBAR" become a review tray with the exact contract call and values (D5); your wallet signs; the result toast links HashScan. The model never signs, arms or moves funds itself.
- I5. History survives a reload (kept per account on this device); "New chat" clears it. Errors (no model key, rate limit) show in plain words in the reserved line under the composer.

## J. Activity (the monitor)
- J1. Activity is a full-width grid of panels, Grafana-like but calm: a time range switch (1h, 24h, 7d) at the top, every panel shares it, hovering a chart shows a crosshair synced across panels.
- J2. Your agent: heartbeat (last tick age, ticks over time, errors), decisions over time stacked by verdict (allowed, asked, refused), spend today vs daily cap, each armed card's token price with its fires marked, per-card metrics (fires, trades, refusals by rule, last fired).
- J3. The Log is a panel here: every decision newest first, live (F1, F2), filterable by verdict and card.
- J4. Network (anonymous): vaults watched, armed cards, decisions per minute by verdict, ticks per minute, agent balance, HCS messages on the topic, last tick. No account IDs of other users appear.
- J5. Every panel has a real empty state; numbers update without a reload and morph rather than jump; no profit or loss figure anywhere.

## H. Quality bar
- H1. Every chain action ends in a toast with a View link to HashScan; failures show the decoded revert in plain words.
- H2. Desktop 1440x900 and phone 390x844 both work; keyboard reachable; reduced motion respected.
- H3. `next build` and typecheck pass; Playwright walks A to G against local api + worker on testnet.
