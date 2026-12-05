# Review log: the Alter app

Reviewers who did not write the code score each area 1 to 10 and name the worst problems; we fix and repeat until every score is 8 or more.

## Round 1 (2026-12-05, feat/app @ 855fc7c)

| Review | Area | Score |
|---|---|---|
| UX | visual craft | 6 |
| UX | motion | 6 |
| UX | copy for a first-time user | 5 |
| UX | density, simple vs advanced | 5 |
| UX | phone | 6 |
| Security | auth and session | 6 |
| Security | per-user scoping | 6 |
| Security | money paths | 4 |
| Security | dev signer and secrets | 5 |
| Security | contract seam | 5 |
| Reliability | acceptance coverage | 4 |
| Reliability | errors shown to the user | 5 |
| Reliability | realtime and consistency | 5 |
| Reliability | deploy readiness | 4 |
| Reliability | readability | 6 |

### Worst problems and what was done
- **Blind schedule signing.** The owner held to sign a schedule ID the api supplied without seeing its contents. Now the browser reads the schedule from the mirror, decodes it, and only enables signing when it is an `ownerSwap` on the owner's vault with the shown token, amount and minimum out and no HBAR attached (fix/web-money).
- **The image carried `apps/web/.env.local`** (dev signer key); `.dockerignore` matched only the root. Now `**/.env*` is excluded from the image and from Vercel uploads.
- **One wallet, many tenants.** `0.0.0123` and `0.0.123` were different accounts with operator-paid vaults. Account IDs are now canonical, sessions use the mirror's ID, `owner_evm` is unique, and deploys have a per-account lock and a daily cap (fix/api-sec).
- **Sign-in message had no domain or expiry.** It now carries domain, uri, chain, issued-at and expiration-time; the browser checks the shape before signing.
- **Sessions stored raw; no rate limits; LLM spend unbounded.** Session IDs are hashed, the cookie is `__Host-` and Secure in production, and nonce, chat, compile, habits wording and vault deploy are rate limited.
- **`/status` leaked other users' account IDs and errors**; heartbeat errors are now a category.
- **A deposit could be signed twice** when saving failed after signing. The sign tray keeps signed IDs and retries only the save.
- **Two workers could double-trade** (rolling deploy). The tick takes a Postgres advisory lock; the intent is stored before the swap; a receipt timeout keeps the tx ID; a revoked agent can no longer ask; signed asks whose schedule is gone are closed.
- **Activity read like a template dashboard**; the Log is now the main column with plain second-person lines, hints are gone, and detail moved behind Advanced. Advanced is a labelled switch in the account menu. Wallet's hero is total value; Charter lost its title; Habits shows "Your cards" with on/off.
- **Tray motion**: content waits for the surface, the bloom takes the trigger's colour, exits ease out, the approval flies to Activity, hold-to-sign drains in 200 ms.

### Still open after round 1
- No Playwright walk A→G in the repo (H3).
- A failed HCS write is never retried (decisions are append-only; needs a migration).
- The web proxy does not forward the client IP, so anonymous rate limits share one bucket.
- A cancelled wallet request can still be signed later in the wallet.
