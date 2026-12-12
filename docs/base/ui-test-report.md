# Live UI test report (Base Sepolia 84532)

Playwright, headless chromium, fake EIP-1193/6963 wallet backed by an in-memory throwaway account. Harness: `scripts/live-ui/`, config `scripts/live-ui/playwright.config.ts` (run: `pnpm --filter @alter/scripts live-ui`). Last full run: run 4 (about 12.7 min). Fixes made after run 4 are NOT re-verified live. Basescan base: https://sepolia.basescan.org/tx/<hash>

## Funds incident (read first)
- Run 4's vault (about 0.0019 ETH) was stranded because the harness swept before withdrawing from the vault. Fixed: `recoverVaults()` now withdraws first.
- Run 5 was killed by a mistaken process kill (my error) right after funding 0.004 ETH. Tx 0xe8455a367b8452ba31687ca26243008d6ecc52181da1220471dccd90a7edcd04 to throwaway 0xf5d713378d5e3c3f18ee3fc7a5331578ed1cca83. The key was in memory only, so it is unrecoverable.
- Net outflow therefore meets or exceeds the 0.006 ETH approval. No further funded runs were made. Deployer balance about 0.0674 ETH.

## Features
| Area | Feature | Result |
|---|---|---|
| Gate | Eligibility gate | PASS |
| Signed out | /dashboard /habits /charter /approvals /activity /agent | PASS |
| Connect | Wallet picker, sign-in, sign out, sign back in | PASS |
| Setup | No-vault dashboard, Deploy buttons, setup tray (explain, limits validation, deploy, deposit) | FIXED (tray vanished after deploy) |
| Dashboard | Tiles, deposit, withdraw, View all | PASS (chip count FIXED) |
| Charter | Limit, cap, allowed/banned stocks, slippage, note, pause/resume | PASS (raw 0x names FIXED) |
| Habits | Address validation, own vault, make-your-own form, search, arm 3 cards | PASS |
| Habits | Cards list toggle/delete | FIXED (harness selector bug; re-run needed) |
| Habits | Read a sample/other account with trades, Replay, arm from history | NOT TESTED (no account on the stack has trades; read failed with a pruned-RPC 502, fixed in code) |
| Approvals | Over-limit asks, bell dot, tap does not approve, hold approves, decline | PASS |
| Activity | Filters, Basescan links | PASS |
| Agent | Console page | PASS |
| Agent | Revoke then restore ("Hand the key back") | FIXED (app bug, not re-verified) |
| Chat | Launcher, suggested question, typed question, deposit, withdraw commands | PASS |
| Chat | Buy command (over-limit, owner signs) | FIXED (success tray stuck open; Escape fallback; not re-verified) |
| Chat | Make-card block, New chat, Esc | NOT TESTED after fix (cascade from the buy failure) |
| Misc | Search menu, bell empty, account menu (copy, dark mode, sign out), settings gear, Esc key | PASS |
| Mobile 390x844 | All pages signed out and in, chat sheet, deposit tray | PASS with notes; "Mobile: sign in" step FAIL (harness) |

## Bugs found and fixed
1. Setup tray unmounted after vault deploy, losing the deposit step (dashboard.tsx, setupOpen state).
2. Vault value chip counted ETH as a stock (dashboard.tsx).
3. Withdraw over-balance error duplicated the hint (vault-trays.tsx).
4. Restore agent sent no address and failed with "agent: Invalid input" (vault-trays.tsx, lib/types.ts).
5. Raw 42-char addresses in Habits headings (habits-place.tsx).
6. Price routes returned raw address and env text in 502s (tokens/price and habits/prices routes). Web container also lacked WETH/V2_ROUTER/BASE vars, so prices always 502ed (docker-compose.yml).
7. Banned/added stocks showed raw 0x in Charter and chat charter block; added name lookup plus quick-add test-stock chips (charter-place.tsx, charter-block.tsx).
8. Chat turn with only quick-reply chips showed an empty message (message.tsx).
9. Buy review showed "137715 of the smallest unit" (sign-tray.tsx, trade-block.tsx, tx/views.tsx notes).
10. Success tray tx id overflowed (tx/views.tsx).
11. /api/habits returned 502 for accounts with trades on a pruned RPC (packages/chain/src/logs.ts, test added).

## Not fixed / observations
- Mobile charter/habits scrollWidth 565/409 > 390 in run 4; cause not identified. k-mobile diagnostic added, not re-run.
- No-vault dashboard copy "Your vault is made when you arm the first one" is stale next to the Deploy button; two Deploy buttons.
- Small touch-target notes on mobile (logo link, View all, Limits).
- Expected 401s when signed out; a CSS preload warning.

## Tx links (prefix https://sepolia.basescan.org/tx/)
Run 4: fund 0x8ab0067dedfa43cda10bbc89cf022c1767b8c55233f7a57ba9185112ec39b029; vault deploy 0x50e1d1e41991a6e9771e720f3f46303ab48c677c8d154ecb95d84c38043fea4e; sweep 0x3503d0968caaf4e9a38ca6a2a05ac9b3810de10bd773328bbe35ac6bc5461833
Wallet txs to the vault: 0x9f2293571531f0f7c5b881df28c9a48c8573d1b0279a451290c0aa8e5e75777b, 0x0466fbc62c2a2a417ea5ae8cf1e3e6bffde73b7aac7ac519d9b15aa23f08c63a, 0x2650e7cab61b0a33cace93fb8a248d1caa4e78f9c4f772b925a08b8cb7f9bdc8, 0xf7e97d4968033cad0a724503adf0313216c777e4e9688124352c4635385247b1, 0x96088355a34944f4f00d1b4e50478835249573b80a6c72ef09868db086702bc1, 0xd2163cec8cbd9cba4d4a85513bdb5895d3622bee7b9f853800fdf2d144a8cc7a, 0x2c5c87949111041bb4302ce592dd40bfdc6f1cabb3a567d17d784c725de9f065, 0x9366b27041bf3f09693d6a24b11c3350446e82686f6985f48cf2a637c8b97076, 0x8efc5778d89dc7a81da5620a12a7bbb0382540f41c37f59bcf58ffe57dc57346, 0x04433195b5677e99b6a2a2974116aac4854679caebf68938296509f3c845a11d, 0x4a3327fff2c027502850e695125304ac2315af9291df72bceff1ea66fd062ed8, 0x8e9789548031ed316fadf719b870f03fee4d05bc180f16fd87522b177f7ee471, 0x1be3fc91067e29353e974b40b40fd324dae3829c1ceacc6658015be7b333cde7, 0x66935086a599692953de74ab1e8c79092dd6a05b922178f60b4d90a9082c96c2
Market mover: +4% tAAPL swap 0x69c7664eefe1791fca31f15c77bae0168c6dad5c1fcf2307f92dd4a1b691d00c; +4% tNVDA swap 0x6b759bd11d9b7429dde02ee46297fe5472f672b5c9857a3de8047e3955cb8eed; -4% tAAPL approve 0x2ab595459aa9ab57c4ead2186338d3c9797e36b8bbb683c5f8ac0b119c0d42d2, swap 0x6859492ffcb187c05cc78fc01d0fdefb425bdc6c2b5ea6b3cf8551d4669d4a99; -4% tNVDA approve 0xae3ef440bffaeda08cf85e7790c577925d7accc8d6ed5983b5620aceb49ddf8a, swap 0x73ee41ee3d72316b59f1c56a8b771a53452e955654dd44d8bd74e0dd91e87ce8
Run 1: fund 0x4930848ccab84eb75ed2eea179d7b0e7e99d6f98b22b4e58a95e20b3ea0f53b4; deploy 0x3908da9fd9b58ad85eb1ddcb72f259f9e9b3ac09ca398190e26901066787ebe9; sweep 0xab1b9916ae00b01758b7e5fe632554e4085b22d2adbe9492270a53bc5e093f05
Runs 2 and 3: hashes not captured (txlog overwritten); funded 0.005 and swept back.
Run 5 (stranded): 0xe8455a367b8452ba31687ca26243008d6ecc52181da1220471dccd90a7edcd04

## Remains
- Re-run live (needs fresh owner approval for funds) to verify fixes 4, 6, 9, 11 and the chat make-card, New chat, delete card and mobile sign-in steps.
- Habits read/replay/arm-from-history with an account that has trades.
- Harness issue: apps/web/lib/wallet/no-static-key.test.ts scans all of apps/web and flags `e2e-live/wallet.ts` (it holds a throwaway key helper). Either move the harness outside apps/web or allow-list e2e-live in that guard test (owner decision; I did not weaken the guard). vitest.config.ts now excludes e2e-live from test collection.
