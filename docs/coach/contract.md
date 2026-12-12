# Coach — contract

Traces to [harness.md](harness.md). Every builder works from this file alone.

## 1. Scope (v1)
Charter **refusals** only: decisions with `event = 'evaluated'`, `verdict = 'refuse'`, `failed_check is not null`, from the
last 7 days, on cards that are still armed or paused. The worker labels each one before `diagnose`:
- explanation = the worker's `GAS_CAP_EXPLANATION` (fee allowance, stored as daily_cap): **left out**, not the owner's doing;
- paused with the paused check's detail = `REVOKED_DETAIL`: passed as **`revoked`**.
Both constants get exported from `apps/worker/src/agent.ts`. `per_trade_limit` is out of scope: it **asks** the owner instead of refusing.
Refusals by the vault on chain (allowed, then the tx reverted) are out of scope too; they come in v2.

## 2. `diagnose()` in `packages/core/src/coach.ts` (pure: no I/O, no clock)

```ts
export type CoachFix =
  | { kind: "resize"; cardId: string; fromEth: number; toEth: number }
  | { kind: "delete_card"; cardId: string }
  | { kind: "raise_daily_cap"; toEth: number }   // opens the existing signed limits flow; never applied server-side
  | { kind: "allow_token"; tokenId: string }       // opens the existing signed allow flow (prepare_command allow_token)
  | { kind: "none" };

export interface CoachFinding {
  key: string;                // `${cardId}:${check}`; daily cap and paused use `owner:${check}`
  check: "slippage" | "daily_cap" | "token_banned" | "token_allowlisted" | "paused" | "revoked";
  cardId: string | null;
  tokenSymbol: string | null;
  refusals: number;           // how many refusals this finding covers
  lastAt: string;             // ISO time of the newest one
  mistake: string;            // one sentence, from a template; every number in it comes from `numbers`
  fixText: string;            // one sentence saying what Apply does ("" for kind none)
  fix: CoachFix;
  numbers: Record<string, number>; // the inputs it was computed from (poolEth, sizeEth, limitPct, …), for re-checking
}

export interface CoachInput {
  refusals: { cardId: string; check: string; at: string; amountEth: number; slippageBps: number }[];
  cards: { id: string; status: "armed" | "paused"; tokenId: string; tokenSymbol: string; side: "buy" | "sell"; sizeEth: number | null }[];
  charter: { maxSlippageBps: number; dailyCapEth: number; bannedTokens: string[]; allowedTokens: string[] }; // now, lowercase ids
  poolEth: Record<string, number>; // tokenId (lowercase) -> ETH reserve; missing = unknown
  spentTodayEth: number;
  dayStart: string;                // ISO start of the UTC day; earlier daily_cap refusals are over
}

export function diagnose(input: CoachInput): CoachFinding[]; // sorted: most refusals first, then newest
```

### Rules
| check | finding | fix |
|---|---|---|
| slippage (buy card, pool known) | "Your {sym} buys of {size} ETH are {share}% of its pool, so each fills about {slip}% worse, over your {limit}% limit." `slip` = the newest refusal's `slippageBps/100` | `resize` to `maxBuyEth(poolEth, limitBps)`; when that is below `CARD_MIN_SIZE_ETH`: kind `none`, mistake adds "This pool is too small to trade at your limit." |
| slippage (sell card, or pool unknown) | same sentence without the pool share | `none`; fixText "" |
| daily_cap | "Your cards spent {spent} ETH today; your daily cap is {cap} ETH, so the rest were refused." | if one card's size > cap: `resize` it to cap; else `raise_daily_cap` to `round2(spent + largest refused amount)` |
| token_banned | "{sym} is on your Charter's banned list, so this card can never trade." | `delete_card` |
| token_allowlisted | "{sym} is not on your Charter's allowed list, so this card can never trade." | `allow_token` |
| revoked | "You revoked the agent's key on your vault, so no card trades." | `none` |
| paused | "Your agent is paused, so no card trades." | `none` |

**Stale refusals are dropped**: banned no longer banned, token now allowed, or a buy card whose size now fits the pool.

**`maxBuyEth(R, Lbps)`** uses the same measure as the worker (`expectedSlippageBps`: spot vs. a Uniswap V2 quote with a 0.3% fee):
`L = Lbps/10000; x = R · (0.997/(1−L) − 1) / 0.997`; returns `0` if `L ≤ 0.003`; then × 0.9 (a margin, because the card fires
while the price moves) and rounded **down** to 2 significant figures. Exported and tested on its own.

Rounding to 2 significant figures: floor/ceil of `n / 10^(floor(log10 n) − 1)`, then `Number(toPrecision(2))`; tests use exact equality.
Text: ETH to at most 6 decimals, percents to at most 1 decimal, trailing zeros trimmed ("1%", "32.8%").

## 3. Storage (`packages/db`, migration `0020_coach_findings.sql`)
`coach_findings(owner_account_id text, key text, finding jsonb, status coach_status default 'open', updated_at timestamptz)`,
`coach_status` a pgEnum (open, dismissed, applied) like `suggestion_status`,, primary key `(owner_account_id, key)`.
The worker upserts the open findings, and deletes `open` rows whose key is no longer found.
A `dismissed` row stays dismissed until a **newer** refusal for that key arrives (`finding.lastAt` > the dismissal time).

## 4. Worker (`apps/worker/src/coach.ts`)
`refreshCoach(deps, ownerId, now)`: builds `CoachInput` from the DB and the chain (`getPool` per card token, reusing a pool already
read this tick), runs `diagnose`, stores the result. Called on the suggestions cycle (10 min) and after any tick that recorded a refusal.

## 5. API (`apps/api/src/routes/coach.ts`)
| route | does |
|---|---|
| `GET /coach` | the signed-in owner's open findings |
| `POST /coach/:key/apply` | `key` URL-encoded. `resize` → card `action.sizeAmount = toEth`, `sourceText` regenerated with `renderCard`; refused 409 if the resized card would copy another armed card (`sameRule`). `delete_card` → same as `POST /cards/:id/delete`. `raise_daily_cap` / `allow_token` → 409 `{ error, block }` with the existing `vault_setup` (limits) block or the allow command, for the wallet. Success marks the row `applied` |
| `POST /coach/:key/dismiss` | marks it `dismissed` |
Every route checks the finding and the card belong to the signed-in owner (404 otherwise).

## 6. Chat
- Tool `show_coach` (no args; `show_*` because it emits a block, as in chat.ts): returns the open findings, each with
  `ref: "coach:<key with . for :>"` (a ref allows one colon) to cite as `[[ref]]`. System prompt line: *when the owner asks what they are
  doing wrong, why trades are refused, or how to improve, call show_coach; explain each finding in plain words using only its
  numbers; never invent a number.* STEP_LABEL "Checking what to improve".
- New block `{ kind: "coach"; findings: CoachFinding[] }`, emitted with the tool result, rendered with Apply / Dismiss.

## 7. Web
`suggestions-tile.tsx`: open findings first, under "Fix this", as `mistake` + `fixText` + Apply / Dismiss. Then the existing suggestions.

## 8. Sample jobs as fixtures (`coach.test.ts`)
1. **tAAPL slippage**: two 0.01 ETH buy cards, pool 0.0207 ETH, limit 100 bps, one refusal each at 3280 bps → two `resize`
   findings, `toEth = 0.00013` (replaces the brief's rough 0.0002, which ignored the 0.3% fee).
2. **tTSLA two cards**: 0.0001 card (no refusal) and 0.01 card, pool 0.02 ETH, limit 100 bps, one refusal at 3350 bps → one finding, big card.
3. **daily cap**: cap 0.02, spent today 0.02, three refusals of 0.01 today on two 0.01 cards → one `owner:daily_cap`, `raise_daily_cap` 0.03.
Plus: no refusals → `[]`; banned → `delete_card`; not allowed → `allow_token`; revoked; yesterday's daily cap → `[]`;
already-resized card or changed Charter → `[]`; pool too small → `none`; sell card → no size.
