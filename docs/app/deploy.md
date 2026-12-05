# Deploy: Railway, one image, four services

Everything runs on one Railway project from the root `Dockerfile`. Each service picks its job with `ALTER_ROLE` (`deploy/start.sh`). Only `web` is public; the api is reached over Railway's private network.

| Service | `ALTER_ROLE` | Public | Notes |
|---|---|---|---|
| Postgres | (Railway plugin) | no | gives `DATABASE_URL` |
| api | `api` | no | runs migrations, then the api on 3001 |
| worker | `worker` | no | the agent loop; exactly one replica |
| web | `web` | yes | `next start` on `$PORT`; custom domain `app.altrego.org` |

## Once: log in and create the project

```sh
railway login            # browser; or: railway login --browserless
railway whoami
cd Alter-repo && railway init --name alter
railway add --database postgres
railway add --service api
railway add --service worker
railway add --service web
```

## Variables (names only; values come from the local `.env`)

Shared by api and worker:
`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `HEDERA_NETWORK=testnet`, `HEDERA_MIRROR_NODE_URL`, `HEDERA_RPC_URL`, `SAUCERSWAP_ROUTER`, `WHBAR_TOKEN_ID`, `SAUCE_TOKEN_ID`, `HCS_TOPIC_ID`, `AGENT_ACCOUNT_ID`, `AGENT_KEY`.

- api: `ALTER_ROLE=api`, `API_HOST=::`, `API_PORT=3001`, `SESSION_SECRET`, `APP_ORIGIN=https://app.altrego.org`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, optional `DEPLOYER_ACCOUNT_ID` + `DEPLOYER_KEY`, `MAX_DEPLOYS_PER_DAY`.
- worker: `ALTER_ROLE=worker`, `WORKER_INTERVAL_MS=5000`.
- web: `ALTER_ROLE=web`, `API_URL=http://api.railway.internal:3001`, `NEXT_PUBLIC_WC_PROJECT_ID`, `NEXT_PUBLIC_HEDERA_NETWORK=testnet`. The two `NEXT_PUBLIC_` values are build args, so set them before the first web build.

Never set `NEXT_PUBLIC_DEV_SIGNER` or `DEV_SIGNER_*` on any service; the build guard refuses them in production anyway.

## Deploy (CI: every push to `feat/app`)

Each service is connected to GitHub `weshallsah/Alter`, branch `feat/app`, so a push builds and deploys all three. Set up once with:

```sh
railway service source connect --repo weshallsah/Alter --branch feat/app --service api   # same for worker, web
railway domain --service web          # https://web-production-4659be96.up.railway.app
```

A manual deploy from a local checkout is `railway up --service <name> --detach`. The worker takes a Postgres advisory lock per tick, so a rolling deploy never runs two trading workers at once.

`.dockerignore` keeps every `.env*` file out of the upload and the image.

## Custom domain (creator)
1. `railway domain app.altrego.org --service web` prints a CNAME target.
2. Spaceship DNS: `CNAME app → <target>`.
3. dashboard.reown.com → the project → Domain allowlist: add `https://app.altrego.org` and the `up.railway.app` URL.
4. Landing's "Launch app" points at `https://app.altrego.org`.

## Checks after deploy
- `https://<web>/api/health` returns ok through the proxy.
- Activity shows "Everyone on Alter" with a recent last check (the worker is ticking).
- Sign in with HashPack on testnet; Wallet shows the vault for that account.
