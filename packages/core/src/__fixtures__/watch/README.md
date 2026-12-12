# Watch fixtures (real recorded data)

Recorded on **Saturday 2026-12-12, 18:26:55–18:27:13 UTC** (US market closed; the last session in the bars
is Friday 2026-12-11) with `curl -L --compressed` from Git Bash on Windows, user agent
`AlterWatch/0.1 (testnet demo app)`, no cookies, no login, at most 1 request per host per 2 seconds.
Raw files are byte-for-byte what the server sent (after gzip decoding). Use only with `WATCH_FIXTURES=1`;
anything built from them is marked `source=fixture`.

## Sources and HTTP status

| File | URL | Status | Content-Type |
|---|---|---|---|
| `news/google-tsla.xml` | `https://news.google.com/rss/search?q=TSLA+stock&hl=en-US&gl=US&ceid=US:en` | 200 | `application/xml; charset=utf-8` |
| `news/yahoo-tsla.xml` | `https://feeds.finance.yahoo.com/rss/2.0/headline?s=TSLA&region=US&lang=en-US` | 200 | `application/xml` |
| (none, see `news/STATUS.md`) | `https://www.reddit.com/r/stocks/search.json?q=TSLA&restrict_sr=1&sort=new&limit=25` | **403** | `text/html` |
| `news/hn-tesla.json` | `https://hn.algolia.com/api/v1/search_by_date?query=Tesla&tags=story&hitsPerPage=25` | 200 | `application/json` |
| `bars/TSLA-5m-60d.json` | `https://query1.finance.yahoo.com/v8/finance/chart/TSLA?interval=5m&range=60d` | 200 | `application/json;charset=utf-8` |
| `bars/AAPL-5m-60d.json` | same, `AAPL` | 200 | same |
| `bars/NVDA-5m-60d.json` | same, `NVDA` | 200 | same |
| `bars/TSLA-1m-1d.json` | `https://query1.finance.yahoo.com/v8/finance/chart/TSLA?interval=1m&range=1d` | 200 | same |

query1 answered every chart request, so query2 was not tried.

## Raw files

- `news/google-tsla.xml`: RSS 2.0, one line, 100 `<item>`s. Each item has `<title>` ("Headline - Publisher"),
  `<link>` (a `news.google.com/rss/articles/...?oc=5` redirect, not the publisher URL), `<guid isPermaLink="false">`,
  `<pubDate>` (RFC 822, `GMT`), `<description>` (escaped HTML: link + `<font>` publisher), and
  `<source url="https://publisher.host">Publisher</source>`. pubDates span 2026-07-12 to 2026-12-12.
  Syndication case: item 0 (Yahoo Finance) and item 10 (TradingView) carry the same headline and the same
  pubDate `Fri, 11 Dec 2026 17:38:49 GMT`.
- `news/yahoo-tsla.xml`: RSS 2.0, pretty-printed, 17 `<item>`s with `<description>`, `<guid isPermaLink="false">`
  (a UUID), `<link>` (the publisher's own URL plus `?.tsrc=rss` or `&.tsrc=rss`), `<pubDate>` (RFC 822, `+0000`),
  `<title>` (no publisher suffix). There is no publisher field; the publisher is the link's host. All 17 are from
  2026-12-12. Not every item is about Tesla (item 0 is about Brevan Howard's 13F).
- `news/hn-tesla.json`: Algolia search response, 25 `hits`, newest first.
- `bars/<T>-5m-60d.json`: Yahoo chart v8, 4,646 timestamps each, 2026-09-18 13:30Z to 2026-12-11 21:00Z,
  60 sessions, 1 half-day (2026-11-27, 09:30–13:00 New York). 19 `close` values are `null` in each file.
- `bars/TSLA-1m-1d.json`: Yahoo chart v8, 391 one-minute timestamps for 2026-12-11 (14:30Z to 21:00Z), 0 nulls.

## Derived files

Made by a scratch script (not in the repo) from the 5m files. Regular hours only: a bar is kept when
`tradingPeriods[k][0].start <= timestamp < tradingPeriods[k][0].end` and its close is not `null`
(2 bars at 21:00Z and 19 null bars dropped per ticker, leaving 4,625). "Trading hours" are counted in bars
(1 h = 12 bars) across sessions, so overnight gaps are skipped. Each segment is 145 bars: 96 before the moment
(8 trading hours), the moment at `bars[96]`, and 48 after (4 trading hours). Shape:
`{ticker, source:"fixture", note, bars:[{at: ISO UTC, close}]}`; closes rounded to 4 decimals. A window is
used only when it has no missing 5-minute bar: all three tickers have 19 `null` closes on 2026-11-05 from
17:15Z to 18:45Z, so no segment touches that stretch.

- `bars/segment-tsla-drop.json`: TSLA, moment 2026-11-20T15:00Z (10:00 New York), close 372.64.
  Prior 4 trading hours (from 2026-11-19T17:30Z, 381.37): -2.29%, across the overnight gap. Next 4 trading
  hours (to 2026-11-20T19:00Z, 350.38): -5.97%. Largest further fall among 262 qualifying gap-free moments
  whose next 4 hours stay in one session.
- `bars/segment-aapl-dip-rebound.json`: AAPL, moment 2026-11-25T15:50Z (10:50 New York), close 345.955.
  Prior 4 trading hours (from 2026-11-24T18:20Z, 353.39): -2.10%. Next 4 trading hours
  (to 2026-11-25T19:50Z, 355.29): +2.70%. Largest rebound among 90 qualifying gap-free moments. No longer a
  sample job (see `segment-aapl-pass.json`); kept as the honest no-alert case: the pattern finds 18 similar
  moments, 1 rose and 3 fell, so `no_edge`.
- `bars/segment-quiet.json`: AAPL, moment 2026-12-02T16:15Z (11:15 New York), close 351.37. Prior 4 trading
  hours +0.24%, next 4 trading hours +0.21% (to 352.11); high-low range over all 145 bars 0.75%. Smallest
  range among 460 gap-free moments (TSLA, AAPL, NVDA) where both 4-hour moves were under 0.3%.
- `bars/segment-aapl-pass.json`: AAPL, moment 2026-12-03T17:25Z (12:25 New York), close 345.78. **Sample job 2**
  (owner decision 2026-12-13: job 2 is cut at a real moment where the pattern bar passed, because the dip-rebound
  segment honestly gives no alert). The 60-day backtest (contract §2.5, raw closes across the overnight jump) finds
  5 passing moments for AAPL, all on 2026-12-03 from 17:25Z to 17:45Z, all `rise` with 4 of 6 similar moments
  rising against a base rate of 0.146; this is the first, and the only one that becomes an alert after the 1 h
  rate limit (the other 4 fall inside its hour). Chosen over the others for that reason: their edges differ by
  less than 0.0002. Prior 4 trading hours (from 2026-12-02T19:55Z, 351.99): -1.77%, across the overnight jump.
  Next 4 trading hours (to 2026-12-04T14:55Z, 348.98): +0.93%, so the real outcome was a rise under the 1% bar
  (the backtest counts it as not a hit). Job history cut at this moment: 4,115 bars. Cut by the same rules as the
  other segments (145 bars, no missing 5-minute bar).
- `news/job1-bad-tsla.json`: 2 bad TSLA headlines from 2 publishers (Electrek, SiliconANGLE), copied from
  `google-tsla.xml` items 7 and 9 (both about the 2026-12-07 merger collapse). `title` has the " - Publisher"
  suffix removed; `url` is the Google News link as recorded.
- `news/job3-routine.json`: 3 routine TSLA headlines (The Motley Fool, Yahoo! Finance Canada, Stock Traders
  Daily) from `google-tsla.xml` items 12, 26 and 78, same treatment.
  Sample job 3 is AAPL (quiet AAPL bars), and these TSLA headlines are injected under ticker AAPL **on purpose**
  (contract §5 Fixtures): no AAPL news was recorded, the job tests that routine news does not move Watch, and a
  headline about another company scores strength 0 ("not about this company"), so it cannot be bad or good news
  for AAPL.
