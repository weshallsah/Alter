# Deploy: web on Vercel, api and worker on Railway

| piece | where |
|---|---|
| web (Next.js) | Vercel, root directory `apps/web` |
| api | Railway service, `ALTER_ROLE=api` |
| worker | Railway service, `ALTER_ROLE=worker`, one replica |
| Postgres | Railway Postgres |

The browser only talks to the web app. Its `/api/*` route forwards to `API_URL` on the server side and passes the session cookie through, so the cookie belongs to the web's domain. The api is public only so Vercel can reach it; set the same `PROXY_SECRET` on both so it answers nothing else.

## Railway (api, worker, Postgres)

Both services build the root `Dockerfile` and pick their job with `ALTER_ROLE` (`deploy/start.sh`: `api`, `worker` or `migrate`). In each service's settings, set the config file path:

- api: `deploy/railway.api.json` (runs migrations before deploy, health check `/health`)
- worker: `deploy/railway.worker.json` (no health check, the worker serves no HTTP)

Variables (set with `railway variable set <KEY> --stdin` so values never land in shell history):

| service | variables |
|---|---|
| both | `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `BASE_CHAIN_ID=84532`, `BASE_RPC_URL`, `V2_ROUTER`, `WETH`, `BASESCAN_URL`, `AGENT_ADDRESS`, `BUILDER_CODE` |
| api | `ALTER_ROLE=api`, `API_HOST=::`, `API_PORT=3001`, `SESSION_SECRET` (32+ chars), `APP_ORIGIN=<web URL>`, `COOKIE_SECURE=1`, `PROXY_SECRET`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, optional `BASESCAN_API_KEY` |
| worker | `ALTER_ROLE=worker`, `AGENT_KEY`, `WORKER_INTERVAL_MS=5000`, `SUGGEST_INTERVAL_MS=600000`, `LLM_API_KEY` |

Only the worker gets `AGENT_KEY`. No service gets an owner key: owners sign in their own wallet.

The image sets `NODE_ENV=production`. The api then exits at boot and names any missing `SESSION_SECRET` (32+ characters), `APP_ORIGIN`, `DATABASE_URL` or `API_HOST`. A worker with missing chain variables or no `AGENT_KEY` stays idle and reports what is missing in its heartbeat (Activity shows it).

## Vercel (web)

Project settings: root directory `apps/web`, Node 22, install command `cd ../.. && pnpm install --frozen-lockfile --filter "@alter/web..."`, build command `cd ../.. && pnpm --filter "@alter/web^..." build && cd apps/web && next build`.

Production variables (`NEXT_PUBLIC_*` are inlined at build time, so set them before deploying):

`API_URL=<Railway api URL>`, `PROXY_SECRET`, `BASE_CHAIN_ID=84532`, `BASE_RPC_URL`, `V2_ROUTER`, `WETH`, `NEXT_PUBLIC_V2_ROUTER`, `NEXT_PUBLIC_WETH`, `NEXT_PUBLIC_BASESCAN_URL`, `NEXT_PUBLIC_BUILDER_CODE`, `NEXT_PUBLIC_WC_PROJECT_ID`, `ENABLE_EXPERIMENTAL_COREPACK=1`.

Deploy from the repo root (`.vercelignore` keeps every `.env*` out of the upload):

```sh
vercel deploy --prod
```

A production build fails without `API_URL`, so set it for every Vercel environment that builds.

## Checks after deploy

- `<web>/api/health` returns `{"status":"ok","db":"up"}` through the proxy.
- `<web>/api/auth/nonce` returns a sign-in message whose `domain:` line is the web's host.
- The app refuses any chain other than Base Sepolia (84532).
- After a deploy, add the web URL to the WalletConnect project's domain allowlist at dashboard.reown.com.
