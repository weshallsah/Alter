# Suggested by Alter — plan

Alter makes its own trading rules from market prices and keeps them in a list on the dashboard. The owner
accepts a suggestion (it becomes a normal armed card, through the same Arm tray and wallet signature as any
other card) or dismisses it. Alter never arms anything on its own.

Habits learn rules from the owner's *own* trades. Suggestions find rules in the *token's prices*, so they
work for an owner with no trading history.

## How a suggestion is made (code, no LLM)

`packages/core/src/suggest.ts`, pure and tested.

1. **Candidates.** For each token and side, a fixed grid of rules:
   - buy after a drop of 2, 3, 5, 8 or 12% within 60, 240 or 1440 minutes;
   - sell after a rise of the same sizes and windows.
   Wait between trades = the window (at least 60 minutes), so one move fires once.
   Buy size: half the Charter's per-trade limit, between 0.5 and 5 HBAR (1 HBAR with no Charter); buys
   stop at 50% of the wallet. Sells sell 25% of the holding.
2. **Replay.** Each candidate is replayed over the last 30 days of the token's SaucerSwap pool prices with
   `replayCard`, the same matcher the live worker uses.
3. **Score.** For each fire, the price 24 hours later: a buy *won* if the price was higher, a sell if it was
   lower. Fires less than 24 hours old are not scored.
4. **Keep** a candidate only with at least 3 scored fires, a win rate of 60% or more, and a median move in
   its favour of at least 1% (more than a round trip's pool fees).
5. **Pick** the best candidate per token and side (win rate, then median move, then fires), and the best 5
   per owner.

Every suggestion carries its evidence (fires, wins, median move, the period, the price count), and the
screen says plainly: *past prices only, not a forecast.*

## Where it runs

- **Worker** (`apps/worker/src/suggest.ts`): a second loop beside the trading tick, every 10 minutes.
  It refreshes every owner with a vault whose last run is 6 hours old or more. Tokens: the Charter's allowed
  tokens plus the listed tokens, less banned ones, at most 8. Prices are read once per token per run and
  shared by all owners. It runs also when the worker has no agent key (it needs only the database and the
  mirror node). `SUGGEST_INTERVAL_MS=0` turns it off.
- **Refresh rules:** a pending suggestion with the same rule is updated, not duplicated; a rule the owner
  dismissed is not offered again for 30 days; a rule already armed as a card is skipped; pending ones that no
  longer qualify become `expired`. Suggestions expire after 3 days.

## Data

New table `suggestions`: owner, token, side, conditions, action, evidence, `rule_key` (dedupe), status
(`pending` / `accepted` / `dismissed` / `expired`), `card_id` once accepted, created / refreshed / expires /
decided times. New table `suggestion_runs`: owner, last run time, what happened. Migration 0016.

## API

- `GET /suggestions`: the owner's pending suggestions with token symbol, card sentence and evidence, plus
  the last run time.
- `POST /suggestions/:id/accept`: the same checks and path as `POST /cards` (Charter ban, pool, selling
  vault, duplicate rule, 10 armed cards, `setTokenAllowed` to sign when needed). Marks the suggestion
  accepted with its card. Answers `{ card, calls }` like every arm endpoint.
- `POST /suggestions/:id/dismiss`.

## Web

A "Suggested by Alter" tile on the dashboard: one row per suggestion (token logo, the card sentence, the
evidence line), **Accept** opens the normal Arm tray, **Dismiss** removes it. Empty state says when Alter
last looked.

## Tests

- core: candidates, scoring, thresholds, the pick, edge cases (few prices, flat prices, unscored fires).
- worker: refresh against a test database with fake prices (insert, update, dismissed and armed rules
  skipped, expiry, run throttling, a token whose prices fail).
- api: list, accept (armed, pending_allow with calls, banned token, expired, someone else's), dismiss.
- web: the tile renders, accept opens the tray, dismiss calls the api.

## A cancelled signature

Accepting a rule for a token the vault does not allow yet saves the card as `pending_allow` and asks for one
`setTokenAllowed` signature. If the owner cancels the wallet prompt, `GET /suggestions` keeps listing that
suggestion with `waiting: { cardId, calls }`, and the tile's pill reads "Sign to finish".

## What real prices give today (2026-12-06)

On Hedera testnet the generator finds nothing: of the listed tokens only SAUCE trades often (441 prices in 30
days, all inside a 5.6% band), and no rule fired more than once, under the 3-fire minimum. The other listed
tokens have 0 to 8 prices in 30 days. The tile then says "Nothing to suggest right now" with the time Alter
last looked. The bars are not lowered to fill the list: one fire is not evidence.

## Not in this version

Chat ("what do you suggest?"), notifications, tuning the grid per token, and an LLM wording pass.
