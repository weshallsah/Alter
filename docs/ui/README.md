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

# Consumer-ready pass (item 7b): screenshots

Taken 2026-12-05 with headless Chrome driven through the DevTools protocol, so the phone shots use a true 390 x 844 viewport (device scale 2, touch) with data loaded. Laptop shots are 1440 wide. All read the live testnet vault 0.0.11740560 with demo mode off; no transaction was sent. In full-page shots the fixed "Ask Alter" button appears where the viewport ended, not at the page bottom.

| File | What |
|---|---|
| `before-7b-laptop.png`, `before-7b-phone.png` | Before 7b (and before 6b): the live containers at 9562b89. |
| `after-7b-laptop.png`, `after-7b-phone.png` | After 7b, this branch's API and web run locally (ports 3101 and 3100): plain labels, summary row with spent today against the daily limit and agent status in words, the first-run checklist (one step left: no habit is turned on), the timeline in sentences, the chat button. |
| `after-7b-chat-phone.png` | The chat pop-up on a phone, full width from the bottom, answering "Why was my last trade refused?" with links to the trades it cites. |
| `after-7b-approval-phone-simulated.png` | **Simulated**: a pending approval written as sentences, with its expiry, and the chat moved aside so it does not cover Approve and Reject. No request existed: the browser's `/api/approvals` answer was replaced inside the page, and POSTs to it were blocked. |
| `after-7b-approval-confirm-laptop-simulated.png` | **Simulated** the same way: the Approve confirm dialog saying what happens and what it costs. "Yes" was not pressed. |
