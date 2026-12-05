# UI pass (item 7): screenshots

Taken 2026-12-05 with headless Chrome against HEAD's API and web run locally (ports 3101 and 3100, `ALTER_DEMO=1` set for that process only), reading the live testnet vault. No transaction was sent.

| File | What |
|---|---|
| `before-laptop.png` | Before the pass, 1440 px wide. |
| `before-phone.png` | Before the pass, nominally 390 px. Chrome's minimum window width is about 500 px, so this capture is laid out at that width and cropped. |
| `after-laptop.png` | After, 1440 px: summary row (vault balance, cap used today, agent, pending approvals) under the header; titles the same size on every panel. |
| `after-phone-loading.png` | After, a true 390 px viewport (inside a 390 px iframe): nothing overflows, the summary is the first thing under the header, and every panel shows its loading state. Data never arrived inside the iframe in headless Chrome, so a loaded phone view was not captured. |

Not shown: the full-width pending-approval block at the top, because no approval was pending and making one needs a testnet transaction.
| `after-live-containers.png` | After `docker compose up -d --build`, the real stack at http://localhost:3000 with `.env` as it is (demo mode off, so Habits shows 0 habits and "20 seeded demo trades are left out"). |
