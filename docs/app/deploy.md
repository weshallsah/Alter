# Deploy: web on Vercel, everything else on Railway

| Piece | Where | URL |
|---|---|---|
| web (Next.js) | Vercel project `alter-app`, root `apps/web` | https://alter-app-delta.vercel.app |
| api | Railway service `api` (`ALTER_ROLE=api`; migrations run in its pre-deploy step and again on start) | https://api-production-6dacf223.up.railway.app |
| worker | Railway service `worker` (`ALTER_ROLE=worker`), one replica | private |
| Postgres | Railway plugin | private |

The browser only talks to the web app. Its `/api/*` route forwards to `API_URL` server-side, passes the session cookie through, and refuses cross-site writes, so the cookie belongs to the web's domain. The api is public only so Vercel can reach it.

## Railway (api, worker, Postgres): CI on every push to `feat/app`

Both services build the root `Dockerfile` and pick their job with `ALTER_ROLE` (`deploy/start.sh`: `api`, `worker` or `migrate`). The image holds only the api and worker: compiled output and production dependencies, no web and no pnpm (about 830 MB, down from 3.1 GB). They are connected to GitHub `weshallsah/Alter`, branch `feat/app`:

```sh
railway login
railway service source connect --repo weshallsah/Alter --branch feat/app --service api   # same for worker
railway domain --service api --port 3001
```

Variables (names only; values come from the local `.env`, set with `railway variable set <KEY> --stdin`):
- api and worker: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `HEDERA_NETWORK`, `HEDERA_MIRROR_NODE_URL`, `HEDERA_RPC_URL`, `SAUCERSWAP_ROUTER`, `WHBAR_TOKEN_ID`, `SAUCE_TOKEN_ID`, `HCS_TOPIC_ID`, `AGENT_ACCOUNT_ID`, `AGENT_KEY`.
- api: `ALTER_ROLE=api`, `API_HOST=::`, `API_PORT=3001`, `SESSION_SECRET`, `APP_ORIGIN=<web URL>`, `COOKIE_SECURE=1`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`; optional `DEPLOYER_ACCOUNT_ID` + `DEPLOYER_KEY`, `MAX_DEPLOYS_PER_DAY`.
- worker: `ALTER_ROLE=worker`, `WORKER_INTERVAL_MS=5000`; optional `MAX_AGENT_GAS_HBAR_PER_OWNER_DAY` (default 2): the most HBAR the agent spends on fees for one owner in one UTC day before it refuses that owner's cards until tomorrow.

The image sets `NODE_ENV=production`. In production the api exits at boot naming any missing `SESSION_SECRET` (32+ characters), `APP_ORIGIN`, `DATABASE_URL` or `API_HOST`, and the worker exits naming any missing `DATABASE_URL`, `AGENT_ACCOUNT_ID`, `AGENT_KEY`, `HCS_TOPIC_ID`, `SAUCERSWAP_ROUTER` or `WHBAR_TOKEN_ID`, instead of running on a random secret, localhost or idle.

The worker takes a Postgres advisory lock per tick, so a rolling deploy never runs two trading workers at once. Before every swap, ask or schedule delete it checks it still holds that lock on the same connection, and stops the tick if not.

### Railway service settings (config as code)

Each service reads its own file, set in its settings under Config-as-code → config file path:
- api: `deploy/railway.api.json`: pre-deploy `node packages/db/dist/migrate.js`, healthcheck `/health`, restart on failure (10 tries).
- worker: `deploy/railway.worker.json`: restart on failure (10 tries), no healthcheck (the worker serves no HTTP).

There is deliberately no root `railway.json`. Railway applies a root file to every service that has no path set, and its `healthcheckPath` would fail every worker deploy.

Migrations: the api's pre-deploy step runs them before the new version takes traffic. `deploy/start.sh` still runs them when the api starts, as a safety net for a service whose config file path is not set (or once config as code stops being read, below). Migrations take a Postgres advisory lock (`runMigrations`), so the pre-deploy run, the start run and a one-off `ALTER_ROLE=migrate` job take turns; a run that finds nothing to do takes about a second. Migrations must stay additive, since the old api keeps serving while pre-deploy runs.

Railway marks config as code (`railway.json`/`railway.toml`) deprecated in favour of Infrastructure as Code (`.railway/railway.ts`). Existing files are read for legacy services until 2027-01-01, and new services cannot opt in. To move, run `railway config migrate` and follow its cutover steps; until then the start-time migration above keeps the api correct either way.

## Local compose

`docker compose up` runs postgres, migrate, api and worker from the root `Dockerfile`, and the web from `deploy/web.Dockerfile` (local only; it is about 2.8 GB because it carries the Next.js build). Compose runs api and worker with `NODE_ENV=development` (override with `ALTER_NODE_ENV`), so a clean clone without a `.env` still starts. To skip the web image, run `docker compose up postgres migrate api worker` and `pnpm --filter @alter/web dev` outside with `API_URL=http://localhost:3001`.

## CI

`.github/workflows/ci.yml` runs on every push and pull request against a `postgres:16` service: `pnpm install --frozen-lockfile`, `pnpm -r build`, `pnpm check:web-bundle` (fails if any `.env` file reached `apps/web/.next/server/assets`), `tsc` in every package plus the api and worker test files, then `pnpm -r --workspace-concurrency=1 test` (packages one at a time, since they share the database).

## Vercel (web)

Project settings: root directory `apps/web`, Node 22, install `cd ../.. && pnpm install --frozen-lockfile --filter "@alter/web..."`, build `cd ../.. && pnpm --filter "@alter/web^..." build && cd apps/web && next build`.
Env (production): `API_URL=https://api-production-6dacf223.up.railway.app`, `NEXT_PUBLIC_WC_PROJECT_ID`, `NEXT_PUBLIC_HEDERA_NETWORK=testnet`, `ENABLE_EXPERIMENTAL_COREPACK=1`.

Deploy from the repo root (`.vercelignore` keeps every `.env*` out of the upload):

```sh
vercel deploy --prod --scope vivek-sahus-projects-6ade22ae
```

Git deploys need the Vercel GitHub app to have access to `weshallsah/Alter`; until then deploys run from the CLI.

Never set `NEXT_PUBLIC_DEV_SIGNER` or `DEV_SIGNER_*` anywhere; the build guard refuses them in production. A production build also fails without `API_URL`, so set it for every Vercel environment that runs `next build` (preview too).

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
