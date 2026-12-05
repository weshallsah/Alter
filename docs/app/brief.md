# Brief: the Alter app, new layout

Date: 2026-12-05. The "Launch app" target behind altrego.org.

## Answers from intake

| Question | Answer |
|---|---|
| What | Redesign `apps/web` with a whole new layout. Keep the useful API wiring and logic (`lib/`), replace every screen. |
| Framework | Next.js (the existing Next 16 app, Tailwind 4) |
| Sign-in | A Hedera wallet (HashPack and others) over WalletConnect. The real owner signs charter changes and approvals. |
| Vaults | One per user. Any wallet can Learn and Prove. Arming the first card deploys that user's own AlterVault and Charter. |
| Must do well | Learn (read history, habits as cards to arm, edit or reject), Prove (replay against your own past: matched, extra, missed), Ask (approvals inbox, sign or reject scheduled transactions), Log + Charter (HCS decisions, limits, pause, revoke) |
| Reference | Family wallet (family.co): calm, one flow at a time in morphing sheets, big numbers, soft motion. Copy the craft, never the content. |
| Brand | From the landing: Inter Tight, the mirrored-a wordmark, light mode with coloured line-art parts, dark mode in meadow green and cream only, Apple-style pill buttons, no gradients or glows |
| Light / dark | Light by default, dark on the toggle, quick crossfade |
| Device | Desktop first, phone must work |
| Chain | Hedera testnet. Mainnet read-only (history). |
| Backend | `apps/api`, `apps/worker` and Postgres run locally on docker-compose for now; hosting decided later |
| Web hosting | Vercel, when the backend has a home |
| Deadline | None. Quality over speed. |
| Repo | weshallsah/Alter, `main`. weshallsah also works in `apps/web`; coordinate before replacing it. |
| Commits | One line, prefixed, max 8 words, no trailers |

## Open, to settle in the contract step

- Per-user vaults: deploy from the user's wallet (they pay gas) or through a factory the api calls.
- The agent account is shared; each vault names it as its agent, revocable by the owner.
- Which owner actions move from the api's `OWNER_KEY` to the browser wallet: charter (setLimits, setTokenAllowed, setPaused), approvals (ScheduleSign), revoke (setAgent).
