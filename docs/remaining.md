# Remaining items (from the reviewer session, 2026-12-05)

Tick an item when its commit lands. One commit each, tests after each.

## Rules for all items

- No testnet transaction without asking the owner first.
- Do not change `evaluate()`, `matchCard()` or the vault's rules.
- The LLM must never execute a trade, arm a card or change policy on its own.
- Do not touch `AlterVault.sol` or deploy anything.

## Done

- [x] A. Demo mode setup: ALTER_DEMO documented, demo scripts stop when off, "Demo data" badge (50a13b9)
- [x] B. api and worker refuse to start when HEDERA_NETWORK and the mirror node URL disagree (92a77c3)
- [x] C. Test scripts build @alter/core, @alter/chain (and @alter/db) first (eafc50c)
- [x] D. docs/brief.md line 47: profit-claims wording (df55f7b)
- [x] Revoked-agent check in the worker (668cdf0)

## To do, in order

- [x] 4. Suggestions and feedback: restore `feedback.ts` from dc38ad3 and the proposals routes, with an accept and decline UI. A suggestion is only a proposal; accepting it goes through the same confirm step as any card.
- [x] 5. Notifications: a toast and a badge in the dashboard for a new approval request, a new suggestion, and a refusal. Browser notifications only if the owner turns them on.
- [x] 6. Chat with the agent: the owner asks about trades, cards, policy and metrics. Answers are built from the decisions table, cards, Charter and metrics passed as context, and cite the decision or card they come from. With no record, it says so. Creating a card from chat still goes through compile and confirm. Chat cannot change policy.
- [x] 7. UI and UX pass, without a redesign from scratch:
  - A top summary: vault balance, cap used today, agent status, pending approvals.
  - Pending approvals are the most prominent thing on the page when one exists.
  - Clear loading, empty and error states on every panel.
  - Consistent spacing, type and buttons; confirm steps on every action that sends a transaction.
  - Works at laptop and phone widths; readable contrast.
  - Before and after screenshots in `docs/ui/`.
- [x] After 7: rebuild the containers and confirm every panel loads against the live vault without sending a transaction. Then stop and report: what passed, what failed, what was not verified.

- [x] 6b. Assistant chat as a pop-up:
  - A floating button at the bottom right of every page. Clicking it opens a chat box above it; it can be minimised and keeps its conversation while the owner moves between pages. On a phone it opens full width from the bottom.
  - It must never cover the Approve and Reject buttons or a confirm dialog.
  - When empty: a short greeting and four suggested questions ("What did my agent do today?", "Why was my last trade refused?", "How much of my daily limit is left?", "How do I teach a new habit?").
  - It answers three kinds of question: (a) about the owner's agent (trades, cards, rules, limits, metrics) with a link to the trade or card it refers to, and "no record" when there is none; (b) about using the app (fund the wallet, set limits, arm or pause a card, approve a request, revoke the agent); (c) general market questions, plain explanations only, no price predictions and no advice on what to buy.
  - Teaching a new card from the chat goes through the existing compile and confirm step, shown inside the chat box. The chat cannot change rules, approve requests or send transactions; for those it points to the right button.
  - A typing state, a clear error with a retry when the LLM call fails, and a clear message when no LLM key is set.
  - Keeps the citation and no-record rules.
- [x] 7b. Consumer-ready UI and UX, for a person who has never used a trading bot and does not know Hedera terms:
  - Plain language on screen, labels only (code names stay): "Rules" for Charter, "Habits" for cards, "Needs your approval" for asks, "Spending limit" for cap; a one-line explanation or tooltip wherever a technical term stays.
  - First-run guide: a short checklist at the top until done (fund the wallet, set your limits, turn on a habit), each step linking to the right place.
  - Summary row kept: spent today against the daily limit as a bar, agent status in words (Active, Paused, Stopped).
  - A pending approval written as a sentence: what the agent wants to buy, how much, why, and when the request expires.
  - Confirm dialogs say in plain words what will happen and what it costs.
  - Activity as a readable timeline ("Bought 0.5 HBAR of SAUCE because the price fell 0.6% in a minute"), the HashScan link a secondary detail.
  - Friendly loading, empty and error states; errors say what to do next.
  - Amounts always show their unit; times relative, with the exact time on hover.
  - Phone and laptop widths, readable contrast, visible keyboard focus, tap-sized buttons.
  - "Demo data" badge and the operational-metrics labels kept; no profit figures.
  - Before and after screenshots at phone and laptop widths in `docs/ui/`.
- [x] After 7b: rebuild the containers, confirm every page and the chat load against the live vault without sending a transaction, confirm no card is armed. Then stop and report, with the transactions and HBAR needed for one final live rehearsal.

## Final check (2026-12-05, 13:09 UTC)

`docker compose up -d --build` at 6f41f67. Every endpoint behind a panel answered 200 against the live vault 0.0.11740560: health, config, status, wallet, wallet/history, decisions, approvals, proposals, cards, metrics, habits; the web app answered 200 and every panel rendered (docs/ui/after-live-containers.png). One chat question was asked (an LLM call, no Hedera transaction); it answered with citations to decisions #38, #39, #40 and the metrics. Last decision (#40) and last vault transaction (0.0.11733148@1796471661.304004001) were the same before and after: nothing was sent.

## Final check after 6b and 7b (2026-12-05, containers started 13:46 UTC)

`docker compose up -d --build` at 2060c47. Through the web proxy, every endpoint behind a page section answered 200 against the live vault 0.0.11740560: health, config, status, wallet, wallet/history, decisions, approvals, proposals, cards, metrics, habits; the web app answered 200. In headless Chrome every section rendered (top, approvals, controls, wallet, add or take out money, agent access, your rules, habits, teach, activity, suggestions, metrics), with no error note and nothing left loading (docs/ui/after-7b-live-containers.png). The chat opened with its four suggestions and answered "How much of my daily limit is left?" from the live wallet record (LLM calls only). Before and after: last decision #40, last vault transaction 0.0.11733148@1796471661.304004001, 25 cards all paused (0 armed), 10 approvals with none pending, balance 6 HBAR, rules v17, agent access ours, not paused. Nothing was sent.

Not verified live: a real pending approval (needs a testnet transaction; shown simulated in docs/ui), toasts arriving in a real browser, the chat's card request confirmed live (compiled only), revoke and restore.

## Next: one live rehearsal (needs the owner's OK; nothing below has been sent)

Two blockers found while planning: the agent pays 2.12 to 2.23 HBAR per ScheduleCreate (one per approval request) and holds 6.26 HBAR, not enough for three requests; and the habit 2c26d38e (−0.64% in 1 min, 3 HBAR) stops at 50% exposure, while SAUCE is about 60% of the wallet now (503 SAUCE ≈ 9.04 HBAR next to 6 HBAR). Steps 1 and 2 fix both.

| # | Who sends | Transaction | Cost (measured fees) | Shows |
|---|---|---|---|---|
| 0 | nobody | Turn on habit 2c26d38e only (database) | 0 | |
| 1 | owner | Transfer 5 HBAR to the agent (`fund AGENT 5`) | 5 HBAR + under 0.01 | |
| 2 | owner | Add money: 12 HBAR into the vault | 12 HBAR + ~0.05 | SAUCE drops to ~45% of the wallet |
| 3 | mover | −0.8% (allowance + swap) | ~0.3–2.8 | |
| 4 | agent | ScheduleCreate (request 1) + HCS | ~2.2 + 0.01 | approval block, toast, phone layout with data |
| 5 | owner | Approve: ScheduleSign; the scheduled ownerSwap runs (3 HBAR from the vault) | ~0.02 + up to ~1.5 gas | Approve path |
| 6 | mover | +0.8% | ~0.3–1.7 | |
| 7–10 | mover, agent | after the 1-min wait: −0.8%; ScheduleCreate (request 2) + HCS; owner Reject (no owner tx); agent ScheduleDelete + HCS; +0.8% | mover ~0.6–4.5, agent ~2.2 + 0.02 + 0.02 | Reject path |
| 11–14 | mover, agent | the same again (request 3, Reject) | mover ~0.6–4.5, agent ~2.25 | two rejections → suggestion + toast |
| 15 | agent | Accept the suggestion (size 3 → 2 HBAR, database); the worker logs it to HCS | ~0.01 | accept path |
| 16 | owner, mover, agent | Optional, for a refusal toast: Pause; −0.8%; refusal logged to HCS; +0.8%; Resume | owner ~0.1–0.18, mover ~0.6–4.5, agent ~0.01 | refusal toast |
| 17 | nobody | Chat: no-record, policy, card request (compile; confirm only after step 20, then turn it off), app help | 0 HBAR (LLM calls) | chat paths |
| 18 | owner | Remove the agent's access (setAgent(0)) | ~0.05–0.09 | "Agent stopped" |
| 19 | owner | Give access back to 0.0.11733148 | ~0.05–0.09 | Active again |
| 20 | nobody | Turn every habit off (database) | 0 | |

Totals, without step 16: owner ≈ 17 HBAR moved (5 to the agent, 12 into the vault) + ≈ 1.8 in fees (owner holds 37.77); agent ≈ 6.8 in fees (6.26 + 5 = 11.26 available); vault spends 3 HBAR on SAUCE (18 → 15 HBAR); mover ≈ 3–14 HBAR in fees and pool cost (holds 202.48). Step 16 adds about 0.2 for the owner and up to 4.5 for the mover. Accepting the suggestion leaves card 2c26d38e at 2 HBAR.
