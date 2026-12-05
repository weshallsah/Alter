# Deploy: web on Vercel, everything else on Railway

| Piece | Where | URL |
|---|---|---|
| web (Next.js) | Vercel project `alter-app`, root `apps/web` | https://alter-app-delta.vercel.app |
| api | Railway service `api` (`ALTER_ROLE=api`, runs migrations first) | https://api-production-6dacf223.up.railway.app |
| worker | Railway service `worker` (`ALTER_ROLE=worker`), one replica | private |
| Postgres | Railway plugin | private |

The browser only talks to the web app. Its `/api/*` route forwards to `API_URL` server-side, passes the session cookie through, and refuses cross-site writes, so the cookie belongs to the web's domain. The api is public only so Vercel can reach it.

## Railway (api, worker, Postgres): CI on every push to `feat/app`

Both services build the root `Dockerfile` and pick their job with `ALTER_ROLE` (`deploy/start.sh`). They are connected to GitHub `weshallsah/Alter`, branch `feat/app`:

```sh
railway login
railway service source connect --repo weshallsah/Alter --branch feat/app --service api   # same for worker
railway domain --service api --port 3001
```

Variables (names only; values come from the local `.env`, set with `railway variable set <KEY> --stdin`):
- api and worker: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `HEDERA_NETWORK`, `HEDERA_MIRROR_NODE_URL`, `HEDERA_RPC_URL`, `SAUCERSWAP_ROUTER`, `WHBAR_TOKEN_ID`, `SAUCE_TOKEN_ID`, `HCS_TOPIC_ID`, `AGENT_ACCOUNT_ID`, `AGENT_KEY`.
- api: `ALTER_ROLE=api`, `API_HOST=::`, `API_PORT=3001`, `SESSION_SECRET`, `APP_ORIGIN=<web URL>`, `COOKIE_SECURE=1`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`; optional `DEPLOYER_ACCOUNT_ID` + `DEPLOYER_KEY`, `MAX_DEPLOYS_PER_DAY`.
- worker: `ALTER_ROLE=worker`, `WORKER_INTERVAL_MS=5000`.

The worker takes a Postgres advisory lock per tick, so a rolling deploy never runs two trading workers at once.

## Vercel (web)

Project settings: root directory `apps/web`, Node 22, install `cd ../.. && pnpm install --frozen-lockfile --filter "@alter/web..."`, build `cd ../.. && pnpm --filter "@alter/web^..." build && cd apps/web && next build`.
Env (production): `API_URL=https://api-production-6dacf223.up.railway.app`, `NEXT_PUBLIC_WC_PROJECT_ID`, `NEXT_PUBLIC_HEDERA_NETWORK=testnet`, `ENABLE_EXPERIMENTAL_COREPACK=1`.

Deploy from the repo root (`.vercelignore` keeps every `.env*` out of the upload):

```sh
vercel deploy --prod --scope vivek-sahus-projects-6ade22ae
```

Git deploys need the Vercel GitHub app to have access to `weshallsah/Alter`; until then deploys run from the CLI.

Never set `NEXT_PUBLIC_DEV_SIGNER` or `DEV_SIGNER_*` anywhere; the build guard refuses them in production.

## Custom domain (creator)
1. `vercel domains add app.altrego.org alter-app` (altrego.org is already on this Vercel account).
2. Spaceship DNS: `CNAME app → cname.vercel-dns.com`.
3. Set `APP_ORIGIN=https://app.altrego.org` on the Railway api.
4. dashboard.reown.com → Domain allowlist: add the web URLs.
5. Landing's "Launch app" points at the app URL.

## Checks after deploy
- `<web>/api/health` returns `{"status":"ok","db":"up"}` through the proxy.
- `<web>/api/auth/nonce` returns a message whose `domain:` line is the web's host.
- Activity's "Everyone on Alter" shows a recent last check.
