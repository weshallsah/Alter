# Watch — brief

## The goal, in one line
Alter watches the prices and the news for the owner's stocks. When something matters, it tells the owner right
away what is likely to happen, why, and the move it would make, then asks "what about you?" It does what the
owner answers, and nothing else.

## What it is
An **agent runtime inside Alter** (worker + api, Claude through the existing `apps/api/src/llm` provider).
Not a Claude Code skill.

## What exists today, and what is new
| Today | New in Watch |
|---|---|
| Suggestions: rules backtested on 30 days of prices, every 6 h (`apps/worker/src/suggest.ts`) | **Pattern match now**: the last hours' price shape compared to past moments; what usually came next |
| Habits from the owner's own trades | — (unchanged) |
| No news at all | **News**: free headlines and forum posts per stock, scored by Claude Haiku |
| Test pools move only when someone runs the market mover | **Follow real prices**: the test pool for each stock is nudged the way the real stock moved |
| Chat orders and cards, both confirmed by the owner (`apps/worker/src/orders.ts`) | **Alert → reply → do exactly that**, through those same orders and cards |

## The flow
1. **Watch** (worker, every few minutes): new headlines, new posts and the price shape for each stock the owner
   can trade.
2. **Judge**:
   - *Pattern*: code, not the model. Find past windows whose shape matches the last N hours, count what
     followed, for example "6 of 8 similar moments fell more than 2% within 4 h".
   - *News*: Haiku labels each headline bad, neutral or good for the stock, with a one-line reason. Code decides
     whether the news is strong enough: several sources agree, it is recent, and it is not a repeat.
3. **Alert only when it matters**: pattern and news together cross a threshold. Quiet hours stay quiet. Each stock
   gets at most one alert per hour.
4. **Tell the owner**, in Suggestions and in chat:
   "tTSLA is likely to fall: 3 bad headlines in the last hour (…), and 6 of 8 similar moments fell more than 2%
   within 4 h. I'd sell 25% now. What about you?" It shows Do it, Something else and Ignore.
5. **Follow the owner's answer only**:
   - "do it" places Alter's move;
   - "sell 50%" or "buy 0.0001 when it drops 3%" becomes that order or card;
   - "no" or "wait" means nothing happens.

   Every trade still passes the Charter: the slippage limit, the daily cap and the banned stocks.

## Words: likely, never certain
Alter writes "likely", says how sure it is and why, and shows the counts and headlines it used. It never says
"will". The numbers come from code. The model never invents a figure. Past patterns and headlines are evidence,
not a forecast.

## Sources (free only, v1)
- **News**: Google News RSS and Yahoo Finance RSS per real ticker (TSLA, AAPL, NVDA), plus Hacker News (Algolia).
- **Forums**: Reddit public JSON (r/stocks, r/wallstreetbets, the ticker's subreddit). Generic user agent, rate
  limited.
- **Real prices**: the Yahoo Finance chart endpoint (minute prices, US market hours). As a fallback, the Chainlink NAV feed Alter already reads for display (`packages/chain/src/reference-price.ts`).
- **X: not in v1.** Its API costs $0.005 per post read. It can be added later behind a switch and a daily
  limit.

## Following real prices
A new worker job (or market-mover mode) compares each real stock's move since the last tick with the test
pool's, and trades the pool toward it using the market mover's key.
- Moves are capped per tick, and the market mover's ETH is checked.
- Outside US market hours, nothing moves.

## Sample jobs to prove it on
1. **Bad TSLA news and a falling pattern.**
   - Alter alerts: "likely to drop, I'd sell 25%, what about you?"
   - The owner replies "sell 50%".
   - Alter sells exactly 50% within the Charter, and Activity shows it.
2. **A tAAPL dip that looks like past rebounds.**
   - Alter offers a buy.
   - The owner says "no, wait".
   - Nothing is traded, and no card is made.
3. **A quiet hour.**
   - Routine headlines arrive and the price barely moves.
   - Alter sends no alert.

## Limits
- **Cost**: at most $0.50 a day of Haiku across all owners. Each headline is scored once, cached and shared
  between owners. When the limit is hit, scoring stops until midnight UTC, and alerts then use the pattern alone.
- **Human gate**: every trade or card comes from an owner's answer. Alter never trades on news by itself.
- **Runs on**: the existing Docker stack (Linux containers), developed on Windows.
- **Judges**: unit tests for the pattern match, alert threshold, answer parsing and price follower. A reviewer
  agent scores the alert wording on the 3 sample jobs: clear, honest about uncertainty, right numbers, one move.
  The live dry runs are on Base Sepolia.

## Risks, said plainly
- The free feeds (Yahoo, Reddit) are unofficial or rate-limited and can change without notice. Watch keeps
  working with whichever sources answer.
- Real news only moves the test prices while the price follower runs and the US market is open.
- Each test pool holds about 0.01 ETH (the market mover holds about 0.02 ETH), so following real prices moves them in small, capped steps. A 1% move costs about 0.00005 ETH.
