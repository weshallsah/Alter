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
- [ ] After 7b: rebuild the containers, confirm every page and the chat load against the live vault without sending a transaction, confirm no card is armed. Then stop and report, with the transactions and HBAR needed for one final live rehearsal.

## Final check (2026-12-05, 13:09 UTC)

`docker compose up -d --build` at 6f41f67. Every endpoint behind a panel answered 200 against the live vault 0.0.11740560: health, config, status, wallet, wallet/history, decisions, approvals, proposals, cards, metrics, habits; the web app answered 200 and every panel rendered (docs/ui/after-live-containers.png). One chat question was asked (an LLM call, no Hedera transaction); it answered with citations to decisions #38, #39, #40 and the metrics. Last decision (#40) and last vault transaction (0.0.11733148@1796471661.304004001) were the same before and after: nothing was sent.
