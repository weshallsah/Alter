# Build guide (read before writing any code)

Read `brief.md`, `style_guide.md`, `spec.md`, `contract.md`, `tasks.md` first. Build against the contract only.

## Rules every worker follows

- **Commits:** one line, prefixed (`feat:`, `fix:`, `update:`, `refactor:`, `chore:`, `test:`), max 8 words, no body, no trailers (no Co-Authored-By, no Generated-with). Never push; the lead pushes.
- **Comments:** only where something non-obvious needs explaining, one line max. No comment blocks.
- **Scope:** touch only the package your task owns. `packages/core/src/app.ts` and `docs/app/` belong to the lead; ask, don't edit.
- **Secrets:** never read, print or commit `.env*` values. Never log keys. Use the env names in the contract.
- **No invented data:** no fake prices, users, balances or decisions in the UI. Empty states say so plainly.
- **No mainnet signing.** Testnet only; mainnet is read-only history.

## Stack

- pnpm workspaces, TypeScript strict, Node 22.
- Web: Next.js 16 app router (`apps/web`), Tailwind 4, `motion` (`motion/react`) for layout, shared elements, trays and text morph. No other UI kit; delete the shadcn `components/ui/*` once unused.
- Wallet: `@hashgraph/hedera-wallet-connect` + the SDK version it peers; versions pinned by U3 after the W0 spike.
- API: Fastify (`apps/api`), Drizzle (`packages/db`), zod schemas from `packages/core`.

## Web code style

- Server components by default; `"use client"` only where state or motion lives.
- Folders by place: `app/(app)/habits`, `approvals`, `log`, `wallet`, `charter`; shared UI in `components/`; tray system in `components/tray/`; wallet in `lib/wallet/`.
- Design tokens as CSS variables in `app/globals.css` (values in style_guide); Tailwind reads them. No hard-coded colours in components.
- Fonts with `next/font` (Inter Tight, IBM Plex Mono for IDs only).
- Art from `public/art/{light,dark}/<name>.png`; swap by theme with two stacked images and opacity, never by re-fetching.
- Every async state has a skeleton with the final geometry. Errors render in the reserved line of the tray or place, never as a layout shift.
- Motion: springs `{ type: "spring", duration: 0.35, bounce: 0 }`; enter from `scale .96, opacity 0`; `useReducedMotion` keeps opacity only. Load the `animate`, `motion-react` and `gesture-ui` skills before writing motion.
- Accessibility: every control reachable by keyboard, visible focus ring in the accent, tray traps focus and restores it on close, `aria-live` for toasts.

## API code style

- Each route validates with the zod schema from core, resolves `req.account` from the session, and scopes every query by it.
- Chain reads go through `packages/chain`; never call the mirror node directly from a route.
- Tests with `vitest` against a real Postgres (docker-compose) and recorded mirror fixtures; never mock the database.

## Proving your task

- Run your package's typecheck and tests, and for web `next build` plus the Playwright check named in your task.
- Screenshots for UI tasks at 1440x900 and 390x844, light and dark, into `out/shots/<task>/`.
- Report: what you built, how you proved it, anything you are unsure about, paths to screenshots. Do not grade your own work; a reviewer will.
