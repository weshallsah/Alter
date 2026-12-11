# UI disclaimer gaps (read-only grep of apps/web, 2026-12-12)

The three required disclaimers:

1. The test tokens (tAAPL, tNVDA, tTSLA) are not real stocks.
2. Tokenized stocks are only for eligible people outside the United States.
3. Alter gives no investment advice.

Method: case-insensitive grep over `apps/web/app`, `components`, `lib`, `public` for "not a real stock", "investment advice", "financial advice", "not advice", "outside the United States", "eligible", "united states", "tokenized", and for the token names. Also `apps/api/src` (chat prompt) and `landing/index.html`. No file in apps/web was edited.

## Result

| Disclaimer | Present in apps/web? | Elsewhere |
|---|---|---|
| 1. Test tokens are not real stocks | **No.** No user-visible string mentions it. `tAAPL` / "Test AAPL" appears nowhere in apps/web source; token names and symbols are read from the chain, so the "(testnet, not a real stock)" suffix shows only if a screen prints the token's on-chain `name()`. Not verified that any screen does. | `TestStock.sol` deploy names (`scripts/base-deploy.ts`, per the migration spec); README; `apps/api/src/routes/chat.ts` mentions "the tAAPL card" only as an example. |
| 2. Tokenized stocks only for eligible people outside the US | **No.** Zero hits for "eligible", "United States" or "outside". | README (new). |
| 3. No investment advice | **No.** Zero hits for "advice" in apps/web. | `landing/index.html:189` "Testnet build. Not financial advice." (landing is separate from the app). The chat system prompt (`apps/api/src/routes/chat.ts:87`) tells the model to say it only knows the vault and not to give advice, but nothing is shown to the user as a static notice. |

Other relevant copy: `apps/web/app/layout.tsx` metadata description is "Alter learns how you trade, then trades like you, inside rules you sign." (no disclaimer, no network mention).

## Where to add them (suggestions, not done)

- App shell footer or account menu, every page: all three in one short line (`apps/web/components/shell.tsx` or `account-menu.tsx`).
- Connect tray (`apps/web/components/connect-tray.tsx`), "Connect wallet" step: all three, plus "Base Sepolia test network only".
- Arm tray and vault setup (`apps/web/components/arm/arm-tray.tsx`, `vault-setup-tray.tsx`, `vault-steps.tsx`): disclaimer 1 and 3 next to the token and the deposit.
- Token picker and anywhere a tAAPL / tNVDA / tTSLA row is rendered (`apps/web/components/habits/token-picker.tsx`, dashboard rows, approvals): a "test token, not a real stock" label.
- First chat message or empty state (`apps/web/app/(app)/chat`): disclaimer 3.
- Landing (`landing/index.html`): disclaimer 3 exists; add 1 and 2, and fix the Hedera copy (see the report).

Suggested wording:

- "tAAPL, tNVDA and tTSLA are test tokens on Base Sepolia. They are not real stocks and have no value."
- "Tokenized stocks are only for eligible people outside the United States. Alter's test tokens are not that product."
- "Alter gives no investment advice."
