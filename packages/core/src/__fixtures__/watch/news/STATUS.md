# Reddit status

`https://www.reddit.com/r/stocks/search.json?q=TSLA&restrict_sr=1&sort=new&limit=25`
was requested on 2026-12-12T18:26:57Z with user agent `AlterWatch/0.1 (testnet demo app)` and no login.

Answer: **HTTP 403**, `content-type: text/html` (a block page, not JSON). The body was not kept.
No `reddit-stocks-tsla.json` fixture exists. Reddit counts as a degraded source; a parser test for it
needs an OAuth-authenticated recording.
