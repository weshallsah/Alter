# Tasks

File-disjoint. Each task names its owner package, its proof, and its done check. Order at the bottom.

| ID | Package (owns) | Work | Proof | Done when |
|---|---|---|---|---|
| L0 | `packages/core/src/app.ts` (lead only) | zod schemas + types for Vault, Call, auth bodies, HCS `owner`/`vault` fields | `vitest` on the schemas | api and web both import them |
| W0 | `scripts/spike-wallet.ts` + a throwaway page | **Spike, before anything else:** connect a real ED25519 HashPack testnet account, sign a message, deploy a vault for it with the agent key, and have HashPack sign `setTokenAllowed(SAUCE,true)` on it | the creator clicks through once; the HashScan tx shows `msg.sender` equal to the stored `owner_evm` | the owner-address rule (contract decision 3) is proven |
| D1 | `packages/db` | migration: `vaults`, `sessions`, `auth_nonces`, owner columns, scoped uniques, backfill | `vitest` + migrate up on a fresh Postgres and on a copy with old rows | migration runs both ways clean |
| A1 | `apps/api` | auth routes + session middleware + cookie | `vitest` against Postgres; signature fixture from a known testnet key | 401 without cookie, 200 with |
| A2 | `apps/api` | scope every route to the session account; `/me`; `/status` per vault | `vitest`: two accounts never see each other's rows | all routes scoped |
| A3 | `apps/api` | `POST /vault` (deploy with agent key), `/habits/arm` → calls, `/cards/:id/confirm`, `/charter/prepare` + confirm, `/approvals/:id` record-only, `/wallet/refresh`; delete `owner.ts` | `vitest` + one live testnet deploy | a fresh account gets a vault and an armed card with only browser signatures |
| K1 | `apps/worker` | per-vault loop, vault/owner into `act` and schedules, HCS fields | `vitest` with two vaults; one live tick on testnet | two users' cards trade from their own vaults |
| U1 | `apps/web` (shell) | Remove the old screens. App shell: top bar, map rail from the five parts (light + dark art), places routing with directional transitions, theme, tokens, type, toasts, skeletons | typecheck, `next build`, Playwright screenshots desktop + phone | matches style_guide layout |
| U2 | `apps/web/components/tray` | The tray system: grows from its trigger, step heights, ✕ ↔ ← morph, text morph by shared letters, reserved error line, phone bottom sheet | Playwright: open, step, back, close, reduced motion | reviewer scores motion 8+ |
| U3 | `apps/web/lib/wallet` | WalletConnect provider, sign-in (nonce → sign → verify), `signCall`, `signSchedule`, dev signer behind the dev flag | unit tests with the dev signer; manual HashPack pass | connect, sign in, sign a call |
| U4 | `apps/web` (Habits) | Learn + Prove: account input, reading state, cards dealing in, sentence + evidence links, edit tray, reject, replay drawn on the real price line, counts morph | Playwright vs local api | spec B and C pass |
| U5 | `apps/web` (Arm) | Arm sequence tray: explain → limits → vault deploy → allow token (sign) → fund (sign) → armed | Playwright with dev signer on testnet | spec D passes |
| U6 | `apps/web` (Approvals, Log) | approvals inbox, hold to sign → ScheduleSign, fly to Log; Log list with live updates | Playwright with dev signer | spec E and F pass |
| U7 | `apps/web` (Wallet, Charter) | balance, spend vs cap, deposit/withdraw, charter edit trays, pause, revoke with hold | Playwright with dev signer | spec G passes |
| C1 | `apps/api/src/routes/chat.ts` + `apps/web/app/(app)/chat` | Chat place end to end (spec I): streaming `/chat` with read-only scoped tools on the Anthropic SDK, card preview → Arm, sourced answers, command → review tray → wallet signs | vitest with a recorded model boundary + real Postgres; Playwright with the dev signer | spec I passes |
| M1 | `packages/db` (worker_ticks), `apps/worker` (write ticks), `apps/api/src/routes/activity.ts`, `apps/web/app/(app)/activity` | Activity monitor (spec J), Log moves in as a panel | vitest; Playwright vs live api + one live worker tick | spec J passes |
| E1 | `apps/web/e2e` | the full walk A→G recorded, against local api + worker on testnet | Playwright video per flow | green run + recordings |

Assets: the five parts (light coloured + dark cream) and eight new drawings (key, pouch, ledger, seal,
hourglass, scale, empty envelope, open padlock) are cut out and recoloured by the lead into `apps/web/public/art/`.

## Order

1. L0 (lead), then **W0 spike with the creator** (needs a HashPack testnet account and the WalletConnect project ID).
2. D1.
3. In parallel: A1→A2→A3 (one api worker), K1 (worker), U1→U2 (web shell + trays, against the contract types with fixtures).
4. U3, then U4–U7 in parallel where files allow (each place is its own folder), then E1.
5. Critique round (reviewers who did not write the code) until every score is 8+, logged in `review_log.md`.
