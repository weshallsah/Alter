# Real stock reference prices (display only)

Next to each test token (tAAPL, tNVDA, tTSLA) the app shows the real stock's reference price, labelled
"Real stock reference (Chainlink, Base mainnet). Display only." Triggers, the worker and `evaluate()` use the pool price and never read this.

## Read-only, mainnet
- `packages/chain/src/reference-price.ts`. The only mainnet access in the app. A viem public client created with the `base` chain (8453), `eth_call` only (`getChainId`, `readContract`). No wallet client, no account, no signing, no transaction. The module refuses a client whose chain id is not 8453.
- Network: `GET https://api.coinbase.com/v1/tokenized-stocks` (symbols, contract addresses) and `GET .../tokenized-stocks/nav-feeds` (token contract -> Chainlink NAV feed address). RPC: `BASE_MAINNET_RPC_URL` (default `https://mainnet.base.org`).
- A test (`reference-price.test.ts`) asserts the source has no write path and the exports contain nothing that signs or sends.

## Where the feed address comes from
The Coinbase `/nav-feeds` endpoint, matched to the token by contract address. Nothing is hard-coded. The module also calls `description()` on the feed and requires it to name the stock (checked live: "Coinbase AAPL", "Coinbase NVDA", "Coinbase TSLA"); otherwise the price is "unavailable". A symbol with no entry in `/nav-feeds` (only 14 of ~498 listed stocks have one when checked) is "unavailable" and the log says what was found.

## Price
`latestRoundData().answer / 10^decimals()` (decimals read from the feed, 8 today), `updatedAt` from the same call.
Multiplier: **not applied.** The API's `nav_price` equals the feed answer exactly (checked for AAPL, NVDA, TSLA) and Base's docs call it "the most recently published Chainlink-based NAV/reference value for the token", so the feed is read as USD per token. NVDAc and AAPLc have multipliers of about 1.0005; the docs do not say whether the feed is per token or per share, so this reading is **unverified**. It is the same reading `scripts/base-deploy.ts` used to seed the pools. If the feed were per share, per-token would be price x multiplier (about 0.05% more).

## State (decided in this order)
1. `unavailable`: no feed, feed read failed, wrong description, answer <= 0, API or RPC down. `price` and `updatedAt` are null.
2. `stale`: last update older than 4 days (a long weekend plus a holiday stays under it),.
3. `closed`: outside US market hours. Text: `market closed, last close Fri 11 Dec 2026, 14:35 ET` (time from the feed's `updatedAt`; the ISO string is the `updatedAt` field).
4. `open`: otherwise.

Market hours: America/New_York, Mon-Fri 09:30 to 16:00, NYSE full-day holidays (New Year, MLK, Presidents, Good Friday, Memorial, Juneteenth, Independence, Labor, Thanksgiving, Christmas; weekend ones shifted). Early closes (13:00) are not modelled, so the half days show "open" for the last three hours.

## Pause flag: unverified, not implemented
Not read. The only pause flag found is the API's `paused_features` (token contract pauses for transfer, mint, burn, seize), which is about the tokenized stock, not the price feed. No registry or feed-state contract with a documented pause read was found, and no ABI was guessed. So `stale` is the 4-day rule only. Also unverified: that the feed holds its last value outside market hours (the docs say so; the 4-day rule does not depend on it).

## API and web
- `GET /reference-prices` (apps/api): no session, no key, cached 60 s (one shared in-flight read). Returns `{ label, prices: [{ symbol, price, updatedAt, state, text }] }`. It is behind the proxy guard like every route but `/health`.
- Web: `apps/web/components/reference-price.tsx`, mounted on the dashboard holding row and under the token picker. It shows nothing for tokens that are not tAAPL, tNVDA or tTSLA.
