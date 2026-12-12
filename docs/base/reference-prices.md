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
Multiplier: **not applied.** The feed is total-return and already per token (documented, see "Is the multiplier applied" below). The API's `nav_price` equals the feed answer exactly (checked for AAPL, NVDA, TSLA). Same reading `scripts/base-deploy.ts` used to seed the pools.

## State (decided in this order)
1. `unavailable`: no feed, feed read failed, wrong description, answer <= 0, API or RPC down. `price` and `updatedAt` are null.
2. `stale`: the registry pause flag is true (corporate action), or the last update is older than 4 days (a long weekend plus a holiday stays under it).
3. `closed`: outside US market hours. Text: `market closed, last close Fri 11 Dec 2026, 14:35 ET` (time from the feed's `updatedAt`; the ISO string is the `updatedAt` field).
4. `open`: otherwise.

Market hours: America/New_York, Mon-Fri 09:30 to 16:00, NYSE full-day holidays (New Year, MLK, Presidents, Good Friday, Memorial, Juneteenth, Independence, Labor, Thanksgiving, Christmas; weekend ones shifted). Early closes (13:00) are not modelled, so the half days show "open" for the last three hours.

## Pause flag: read from the Onchain Registry (verified)
Base's "List Tokenized Stocks" page (https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks.md, sections Corporate Actions and Price Feeds) says: "the Onchain Registry sets `paused = true` so the Chainlink NAV feed freezes", the feed "reads the multiplier and a pause flag from Coinbase's onchain oracle registry, a single contract (separate from the tokens) that returns both values for a token in one call", and gives the address `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD`. The docs do **not** quote a function name or signature. How the read was confirmed anyway:
1. Basescan-style source: Sourcify has a verified match for that address on chain 8453 (`https://sourcify.dev/server/v2/contract/8453/0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD?fields=abi`). Its ABI has `getOracleParams(address token) view returns (uint256 multiplier, bool paused)`, a `setOraclePaused(address,bool)` setter (role `PAUSER_ROLE`) and an `OraclePausedSet(address indexed token, bool paused)` event. Only the getter is used.
2. Selector: viem `toFunctionSelector("getOracleParams(address)")` = `0xd4197e82`, which is present in the contract's deployed bytecode dispatcher (`eth_getCode`), as is `0x0dd9faaf` = `setOraclePaused(address,bool)`.
3. Live `eth_call` on Base mainnet (`https://mainnet.base.org`, 2026-12-12), `getOracleParams(token)` on the registry:
   - AAPLc `0xb200000000000000000000C2e324d24d7eEcd1fb` -> `(1000500389301980219, false)`
   - NVDAc `0xb20000000000000000000078ee7ce2fE4908108C` -> `(1000537939576369481, false)`
   - TSLAc `0xb2000000000000000000001e800a7f5189430cD0` -> `(1000000000000000000, false)`
   The multiplier (WAD) matches the multiplier the Tokenized Stocks API reports for each token (about 1.0005, 1.0005, 1.0), so the key is the token contract address and the values are sane.

Not the same thing: the token's own `paused_features` / `pausedFeatures()` / `isPaused(feature)` (B20 token pause: TRANSFER, MINT, BURN, SEIZE). The docs say that during a corporate action "the token is not paused onchain", so it is not a price-freeze signal and is not read.

Behaviour (`classify`, `paused: boolean | null` on every row and in `GET /reference-prices`):
- `paused === true`: state `stale`, text `reference paused during a corporate action (registry flag), last update ...`, regardless of age or market hours. The price shown is the frozen last value.
- `paused === false`: the 4-day rule and market hours decide, as before.
- Read failed or unexpected shape (`paused === null`): the 4-day rule decides and the text ends with `; pause flag unavailable`. The failure is logged.
- `unavailable` rows have `paused: null`.
The registry read is one `eth_call` per token, in parallel with the feed reads, through the same read-only client (still only `getChainId` and `readContract`; the setter is never in the ABI the code uses).

Still unverified: no doc page quotes the getter signature (the confirmation above is Sourcify's verified source + selector + live reads, not Base docs); a `paused = true` reading has never been observed live (all three were false), so the true path is covered by mocked tests only; whether the registry address can change (it is hard-coded, taken from the docs); that the feed holds its last value outside market hours (docs say so; the 4-day rule does not depend on it). Live corporate actions exist right now (`/corporate-actions` lists ANNOUNCED cash dividends for AVGOc, PFEc, MTNc and others, none for AAPL/NVDA/TSLA), so the flag is expected to flip for those tokens, not ours.

## Is the multiplier applied to the feed answer? No (confirmed by the docs)
The same page says "the token's total-return value tracks `Underlying Equity Market Price x Multiplier`" and, under Price Feeds, "Token Price = Underlying Equity Market Price x Multiplier"; "Coinbase feeds report **Total Return Values** rather than raw equity prices, so the price reflects the underlying's total return including corporate-action adjustments"; and the feed "publishes underlying price x multiplier" when not paused. So the feed answer already is the price per TOKEN and applying the multiplier again would double count it. The Tokenized Stocks API describes `nav_price` as "a total-return reference value" read from the feed (`api-reference/list-tokenized-stocks`), and the overview says `multiplier` converts token units to shares (token units x multiplier = shares), which is a share-count conversion, not a price adjustment. This replaces the earlier "unverified" note: it is now documented.

## API and web
- `GET /reference-prices` (apps/api): no session, no key, cached 60 s (one shared in-flight read). Returns `{ label, prices: [{ symbol, price, updatedAt, state, paused, text }] }`. It is behind the proxy guard like every route but `/health`.
- Web: `apps/web/components/reference-price.tsx`, mounted on the dashboard holding row and under the token picker. It shows nothing for tokens that are not tAAPL, tNVDA or tTSLA.
