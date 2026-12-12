# Stocks Maxxing: submission pack for Alter

Written for: the Alter owner, to submit by **11:59 PM UTC, Sat 12 Dec 2026 (= 05:29 IST, Sun 13 Dec)**. Source: base.org/stocksmaxxing and its Official Rules (read 2026-12-12). Nothing here has been posted or submitted; that is yours to do.

## Pick the track
**Agentic Stock Finance** ($20,000 Base pool). Alter is an agent that trades stock-linked tokens for its owner from a vault the owner holds, inside limits the owner sets, and asks first when a trade is over a limit. Enter one track only (one submission per track; one prize per project).

## What the rules require (all three, or the entry is incomplete)
1. A **public X post with a video demo** (for example a Loom) that explains how it works and **tags @buildonbase**.
2. The official **Submission Form** (linked from the Quest Page; asks for the X post link, the track, and a description of what was built during the Quest Period). "A Submission is not complete until Sponsor receives the Submission Form."
3. Any extra requirements in the track section (the fetched text did not show a "Show us" list; check the track on the page).
Also on the page: an "Apply Now" Google Form. Rules say you can still submit if you did not register.

## Eligibility checks for us (honest status)
| Rule | Status |
|---|---|
| Built on, or meaningfully integrates with, Base | Yes: Base Sepolia (84532) app; reads the real tokenized-stock data and Chainlink NAV feeds from Base mainnet, read-only. Testnet entries "will not be judged less favorably". |
| "Projects that enable trading for US users are not eligible" | Alter trades only labelled TEST tokens on a testnet. It still shows an eligibility gate (18+, not in the US or a restricted jurisdiction) and the verbatim Base disclaimer. See the gate commit. |
| Team launched a token earlier = not eligible | Alter has launched no token. |
| Original work; pre-existing code allowed if the form says what was built during the period | The agent/vault/limits design existed from the earlier Hedera build (ETHGlobal Agentic Markets). **State this in the form**, and list what was built in the quest window: the Base port (viem chain layer, Uniswap V2 vault, owner-signed injected-wallet flow, API vault verification), the three test stock tokens and pools, real-stock reference prices from Chainlink NAV feeds, eligibility gate, habits across several tokens, Builder Codes attribution. |
| No misrepresenting endorsement; do not claim rights the asset lacks | Test tokens are named "Test AAPL (testnet, not a real stock)"; README and UI say they carry no claim on any company's shares. |
| Entry must not require purchase or wallet funding | A judge can watch the video and read the repo; a live demo needs only free testnet ETH. |
| Winners need ID/age/residence verification, W-9/W-8, respond in 7 days | Yours to prepare. |

## Draft X post (edit; keep the tag; attach the video)
> Alter: an agent for stock-linked tokens on @base that you can actually leash.
> You teach it a habit ("buy tAAPL after an 8% dip"), it trades from a vault YOU own, inside per-trade and daily limits enforced by the contract. Over the limit? It asks you first. Revoke it any time.
> Live on Base Sepolia with test stock tokens, real-stock reference prices from Chainlink NAV feeds. Built for #StocksMaxxing @buildonbase
> [video] [repo link]
> Test tokens are not real stocks. Real tokenized stocks are only for eligible people outside the U.S. Not investment advice.

## Draft form answers
- **Track:** Agentic Stock Finance.
- **One line:** An owner-leashed trading agent for stock-linked tokens on Base: habits become cards, the vault contract enforces limits, the owner signs anything over them.
- **What it does:** see README. Core flow: owner connects MetaMask/Coinbase Wallet on Base Sepolia, creates their own vault, teaches Alter a habit in chat or by building a card (one habit can cover several tokens), the worker watches Uniswap V2 pool prices and trades within limits (allow), asks for approval over them (ask), or refuses. Every decision is logged; the owner can decline, revoke or restore the agent.
- **Base integration:** Base Sepolia vault + Uniswap V2 pools for three test stock tokens; Coinbase Tokenized Stocks API for symbols, decimals and multipliers; Chainlink NAV feeds on Base mainnet (read-only) for the reference price beside each test token; Builder Codes attribution on transactions (when a code is configured).
- **Built during the Quest Period:** see the table above (do not claim the original agent/vault design as new).
- **Links:** repo (make it public first), X post, video.

## Demo script (Loom, about 2 minutes)
1. Open the app: eligibility gate, then the dashboard footer disclaimers (test tokens, US exclusion).
2. Connect wallet; app switches to Base Sepolia (84532). Create the vault from the wallet (shows owner = your wallet).
3. Token picker: tAAPL / tNVDA / tTSLA buttons, with the real-stock Chainlink reference price beside each (say it is display only).
4. Teach a habit in chat, tick two tokens, arm both.
5. Move a pool price with the market mover (say it is staged on testnet): in-limit buy executes, show Basescan link.
6. Over-limit request: approval inbox, owner wallet signs ownerSwap. Decline a second one.
7. Revoke the agent: status "Agent stopped"; restore it.
8. Say the limits live in the contract, not the app.
**Needs funded wallets and a deployed demo: not possible until the deployer is funded.**

## Gaps you should know about before submitting
- Nothing is deployed on Base Sepolia yet (wallets at 0 ETH at last check): no test tokens, pools or vault, so no recorded demo and no Basescan links.
- The scripted end-to-end run (work order step 7) is not written or run.
- Eight e2e specs from the port are stale and fail (see night-log); unit and component suites pass.
- A Builder Code must be registered by you at dashboard.base.org; none is set.
- Judging criteria were not published in the pages I could read: weights are unknown.
