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

## Final check (2026-12-05, 13:09 UTC)

`docker compose up -d --build` at 6f41f67. Every endpoint behind a panel answered 200 against the live vault 0.0.11740560: health, config, status, wallet, wallet/history, decisions, approvals, proposals, cards, metrics, habits; the web app answered 200 and every panel rendered (docs/ui/after-live-containers.png). One chat question was asked (an LLM call, no Hedera transaction); it answered with citations to decisions #38, #39, #40 and the metrics. Last decision (#40) and last vault transaction (0.0.11733148@1796471661.304004001) were the same before and after: nothing was sent.
