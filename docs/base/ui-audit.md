# Web UI audit on Base Sepolia (2026-12-12)

Method: static read only. `grep -i` for hedera, hbar, hcs, saucer, schedule, tinybar, hashscan, mirror, hashpack, walletconnect, dev-signer, OWNER_KEY over `apps/web/{app,components,lib,e2e}` (no hits outside tests, comments about upgrade and wording), and every path the web passes to `api()` / `fetch` compared with the routes registered in `apps/api/src/routes/*.ts`. Nothing was run against a chain or the api; whether each page renders with real data is **unverified**.

## API routes the web calls vs routes that exist

Real routes: `/health /me /auth/{nonce,verify,logout} /vault/deploy-config /vault/register /wallet /wallet/{refresh,agent,agent/confirm,agent/revoke} /charter /charter/prepare /cards /cards/compile /cards/:id/{status,delete,confirm} /habits /habits/{arm,reject} /decisions /status /activity /network /agent/{events,stream,summary} /approvals /approvals/:id /suggestions /suggestions/:id/{accept,dismiss} /trade/prepare /trade/orders /trade/orders/:id /chat`.

Every path the web calls is in that list. The removed routes `POST /vault` and `POST /vault/upgrade` are not called anywhere (only `/vault/register`). Web-local routes `/tokens/price`, `/habits/prices`, `/api/[...path]` proxy, `/api/chat`, `/api/agent/stream` exist in `apps/web/app`. `/api/dev-signer` and WalletConnect are gone. `lib/wallet` has the injected-wallet backend only.

## What stays (no leftover found)

| Page | Depends on | Verdict |
|---|---|---|
| `/dashboard` | `/wallet`, `/cards`, `/suggestions`, `/activity`, `/status`, wallet trays (deposit, withdraw, revoke, restore via `/wallet/agent*`) | stays |
| `/habits` | `/habits`, `/habits/prices`, `/cards`, `/habits/arm`, `/habits/reject`, `/tokens/price`, arm tray (owner-signed `setTokenAllowed`, vault creation via `/vault/register`) | stays |
| `/agent` (Advanced tab only) | `/agent/summary`, `/agent/events`, `/api/agent/stream`, `/cards` | stays |
| `/approvals` | `/approvals`, `/approvals/:id`; owner wallet sends `ownerSwap` / `ownerSell` (no scheduled tx) | stays |
| `/charter` | `/charter`, `/charter/prepare`, owner-signed `setLimits` / `setTokenAllowed` | stays |
| `/activity` | `/activity`, `/decisions`, `/habits/prices` | stays |
| `/chat` | `/api/chat` and chat tool blocks; opens the Dashboard with the chat popover | stays |
| `/log`, `/wallet` | redirects to `/activity`, `/dashboard` | stay |
| `/` | redirect to `/dashboard` | stays |
| `/tx-preview` | dev only | already `notFound()` when `NODE_ENV=production` |

## What is hidden

Nothing was hidden: no screen or button was found that depends on Hedera, HCS, scheduled transactions, SaucerSwap, or a removed route, so no nav link was removed and no route was changed to `notFound()`.

Leftovers that are harmless: `components/sign-tray.tsx` and `components/tx/summary.ts` still handle calls on two vaults ("an upgrade"); no UI starts an upgrade, since `/vault/upgrade` is gone, so the branch is dead. Remove later if wanted.

## Unverified / watch

- Habit replay and Activity price charts read pair `Sync` logs in 200-block windows (public RPC limit); they may be slow or empty on a fresh deployment. Not run.
- `e2e/*.spec.ts` (Playwright) and `e2e/mock.mjs` were not run, and may still assert old copy.
- Chat needs a model key on the api; with none the composer says so.

## Disclaimers added (see `lib/disclaimers.ts`, `components/disclaimers.tsx`)

- Footer on every `(app)` page (`components/shell.tsx`): all three, plus "Base Sepolia test network only."
- Vault creation explainer (`ExplainContent`): all three. Arm review step: all three. Arm "Allow token" step: disclaimers 1 and 3.
- Token picker (Make your own card): all three, and a "(testnet, not a real stock)" tag after a tAAPL/tNVDA/tTSLA symbol.
- The same tag is shown after the symbol on dashboard holdings, habit cards, the Charter token list, the arm review sentence and the account-menu balance (a line under it).
- Chat composer note: "Alter gives no investment advice."
- Not tagged: the text-only places that print a symbol inside a sentence (toasts, chart labels, approval and decision titles, agent console, activity price panel). They carry the footer only.
