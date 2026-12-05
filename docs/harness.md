# Stage map: Phases B to G

Every stage writes a file or a log line, every gate names its evidence, and nobody judges their own work.
Gate results are appended to `docs/gate_log.md` by `scripts/gate.ts`.

| # | Stage | In | Out | Who works | Gate: evidence | Who judges | Deterministic? |
|---|---|---|---|---|---|---|---|
| 0 | Preflight | – | `gate preflight` exit code | script | Node 22, pnpm, `.env` names present, mirror node reachable, unit tests green | script | yes |
| 1 | Contract | brief | this file, "Interfaces" below | lead | owner OKs this file | owner | no |
| B1 | History reader and price series | contract | `packages/chain/src/history.ts`, `prices.ts`, sample JSON | worker | `gate b`: live read returns ≥ 1 trade and ≥ 2 price points for a known account, or the labelled sample loads through the same interface; unit tests green | script, then reviewer | yes |
| B2 | Seed history | B1 | `scripts/seed-history.ts`, `docs/seed_run.md` (tx links) | lead | **owner approves before it runs (first on-chain run)**; after: reader returns about 20 owner swaps | owner, script | yes |
| C | Habit extraction | contract | `packages/core/src/habits.ts`, fixtures, tests | worker | `gate c`: tests green, including the no-habit fixture and the 4-trade (below minimum) fixture | tests, then reviewer | yes |
| D | Replay | C | `packages/core/src/replay.ts`, tests | same worker as C | `gate d`: tests green; report has no profit or loss field | tests, then reviewer | yes |
| E | Act and log | C | evidence hash on cards and HCS entries, migration; suggestions restored (item 4) | lead | `gate e`: tests green; HCS decision schema carries `evidenceHash`; suggestions come from a fixed rule and accepting one needs `confirmed: true` | tests | yes |
| F | Ask, and the full run | B to E | `scripts/gate-run.ts`, `docs/gate_run.md` | lead | `gate f`: the seven steps of the plan's gate each print PASS with a transaction or schedule ID | script, owner reads the log | yes |
| G | Dashboard | API contract | Habits, Wallet, Activity panels; `/habits` routes | worker (web), lead (API) | `gate g`: API tests and web tests green; build passes; the three sample jobs give the expected result through the API | tests, then reviewer | partly |
| R | Review | all | `docs/review_log.md` | reviewer agents that wrote none of it | every dimension 8+; the 3 worst findings fixed and re-scored | reviewers | no |
| S | Ship | all | README, DEMO, AI_USAGE updated; commits per phase | lead | owner reads the summary | owner | no |

Dropped from the harness pattern, with reasons: no reference product (the plan is the reference), no
install script or skill pack (this is one run in one repo), no Workflow fan-out (not asked for).

## Rules that hold in every stage

- Signers are testnet only (`assertTestnet()` stays). The history reader takes a `network` argument and never signs.
- No profit claims and no comparison against other strategies. Factual figures such as average buy price and value at current pool price are allowed and labelled as such. Replay reports counts only.
- The LLM never decides a trade and never produces a number. The model only picks one of three code-built sentences; if the call fails or its answer is not exactly one of them, the first is used (changed in review round 3: no filter on free text held up).
- Seeded data is labelled `seeded demo data` in the API response and in the dashboard.
- State lives in files and the database, so a stage can be re-run.

## Interfaces (the contract every stage builds against)

Amounts are decimal numbers of whole units. HBAR is written `"HBAR"`; other tokens by Hedera ID.

```ts
// packages/core (pure)
type Network = "testnet" | "mainnet";
interface Trade { ts: string /* ISO, consensus time */; tokenIn: string; tokenOut: string;
                  amountIn: number; amountOut: number; txId: string }
// PricePoint already exists: { at: string; price: number /* HBAR per whole token */ }

interface Habit { token: string; medianDipPct: number /* negative */; medianSize: number /* HBAR */;
                  medianGapMin: number; takeProfitPct?: number; count: number; periodDays: number;
                  evidenceTxIds: string[]; windowMin: number /* added: the card needs it */ }

extractHabits(trades: Trade[], pricesByToken: Record<string, PricePoint[]>, opts?): Habit[]
habitToCard(habit: Habit): CardInput            // a draft
habitSentence(habit: Habit, symbol?: string): string
evidenceHash input: canonicalJson of the habit with evidenceTxIds sorted (sha256 taken by the caller)

interface ReplayReport { fired: number; coincided: number; extra: number; missed: number;
                         realTrades: number; toleranceMin: number; fires: { at: string; matchedTxId?: string }[] }
replayCard(card, prices: PricePoint[], trades: Trade[], opts?): ReplayReport

// packages/chain (I/O)
readSwapHistory(accountId: string, network: Network, opts?): Promise<Trade[]>
readPoolPrices(tokenId: string, network: Network, range: { from: Date; to: Date }): Promise<PricePoint[]>
// both also loadable from a sample file with the same return types; the result carries source: "live" | "sample"
```

### Decisions fixed here

1. **A buy** is a swap of HBAR for a token. **Its dip** is the price change over the preceding window, measured just before the buy, with the last price before the window carried forward to the window start (pool prices only change when someone swaps).
2. **Window**: extraction tries 1, 5, 15, 60 and 240 minutes and keeps, per token, the shortest window that has at least 5 buys following a drop of at least 0.2% and at least 80% as many as the best window. (Changed after the first live run: "most buys wins" picked a 60-minute window because of an unrelated slow drift.)
3. **A habit** needs at least 5 supporting buys of one token. Fewer gives no habit. A buy that follows the account's own sell of that token inside the window does not count (added after gate G: the market-mover account, which sells and buys back, was shown a habit). Sells for HBAR that together are worth less than half the buy are ignored; a sell for another token always counts (review rounds 2 and 3).
4. **Draft card from a habit**: trigger at 0.8 × the median dip (so a typical trade of the owner clears it), size = median size, wait = half the median gap (at least 1 minute), window = the habit's window, exposure limit 100%. The owner can edit every number before arming.
5. **Take profit** is reported on the habit when there are at least 3 sells matched first-in-first-out to buys. It is shown, not automated: the wallet contract gives the agent no sell.
6. **Replay** steps through the price series, calls the same `matchCard()` the worker uses, with exposure taken as 0 (it is unknown for the past). A fire coincides with the first real buy made at or after it, within the tolerance (default: the card's window). Each real trade is matched at most once; a buy before the fire never counts (changed in review round 2: pairing in both directions matched fires with the wrong buys). The API bounds the replay to the owner's own trading period for the token.
7. **Evidence hash**: stored on the card and written in every HCS decision entry made by that card as the optional field `evidenceHash`. Old entries stay valid.
8. **Arming** is offered only for habits found on the owner's own testnet account, and the request must carry the evidence hash the owner was shown (409 if the history changed). Other accounts and mainnet are view-only.
9. **Rejecting** a habit stores a card with the new status `rejected`, so it is not offered again.
10. **Suggestions are back (item 4 of docs/remaining.md).** `packages/core/src/feedback.ts` is a fixed rule, not a model. A suggestion is only a proposal: accepting it is the owner confirming the changed card, and the worker writes the diff to HCS as `card_update`.
