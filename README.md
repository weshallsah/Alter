# Alter

**Your trading alter ego, under your rules.** Alter is a control dashboard for a personal trading agent on Hedera testnet, built for the ETHGlobal Agentic Markets hackathon.

The owner writes a **Charter** (spending limits, allowed and banned tokens) and teaches the agent **pattern cards** ("if SAUCE drops 5% in an hour, buy $10 of it"). The agent has its own Hedera account and trades on SaucerSwap through the owner's **smart wallet**: a contract that holds the funds, gives the owner full control, and lets the agent act only as a revocable session key inside the Charter's limits. Every decision the agent makes, including the ones it refuses, is logged to the Hedera Consensus Service (HCS).

> Testnet only. This is a hackathon project, not financial advice, and it must not be pointed at mainnet.

## Architecture

```
            ┌────────────┐   HTTP    ┌────────────┐
  Owner ──▶ │  apps/web  │ ────────▶ │  apps/api  │ ──┐
            │  Next.js   │           │  Fastify   │   │
            └────────────┘           └────────────┘   ▼
                                                 ┌──────────┐
                                     ┌─────────▶ │ Postgres │
                                     │           └──────────┘
            ┌─────────────┐          │
            │ apps/worker │ ─────────┘
            │ agent loop  │ ──▶ AlterWallet ──▶ SaucerSwap    (Hedera testnet)
            └─────────────┘ ──▶ HCS topic (decision log)
```

- **`packages/core`**: shared zod schemas and types (Charter, Card, Intent, Decision) and the pure `evaluate(intent, charter, state)` function. No network or database imports.
- **`packages/db`**: Drizzle schema, migrations and the Postgres client, shared by the API and the worker.
- **`apps/api`**: Fastify server. Owns the Charter, cards and approvals, and wraps the LLM that turns the owner's words into cards.
- **`apps/worker`**: the agent loop. Watches prices, turns armed cards into intents, evaluates them and acts.
- **`apps/web`**: Next.js dashboard with three areas: Wallet, Teach, Activity.
- **`contracts`**: Hardhat project for `AlterWallet.sol`, the owner's smart wallet. It holds the funds and enforces the Charter on the agent's session key.
- **`scripts`**: one-off Hedera scripts (create the HCS topic, move the demo market).

A decision has one of three verdicts: **allow** (trade goes ahead), **ask** (waits for the owner's approval) or **refuse**.

## Run it

### With Docker

```sh
docker compose up --build
```

This starts Postgres, applies the migrations, then starts the API, the worker and the web app. No `.env` is needed for this.

- Web: http://localhost:3000 (the home page shows whether the API is healthy)
- API health: http://localhost:3001/health

### Without Docker

Needs Node 22.10 or newer, pnpm 12 and a Postgres you can reach.

```sh
cp .env.example .env        # then fill in what you have
pnpm install
pnpm -r build
pnpm -r test
pnpm db:migrate             # applies packages/db/drizzle to DATABASE_URL
pnpm dev:api                # http://localhost:3001
pnpm dev:worker
pnpm dev:web                # http://localhost:3000
```

To start only Postgres from Compose: `docker compose up postgres`.

### Other commands

| Command | What it does |
|---|---|
| `pnpm db:generate` | Generate a new migration after editing `packages/db/src/schema.ts` |
| `pnpm --filter @alter/contracts build` | Compile the contracts with Hardhat |
| `pnpm --filter "!@alter/contracts" -r build` | Build everything except the contracts |

## Configuration

Every variable is listed with a one-line comment in [.env.example](.env.example). `.env` is git-ignored and must never be committed.

`OWNER_KEY` in the backend is a **demo-only shortcut**. In a real product the owner signs in their own wallet and the backend never holds that key.

## Status

Scaffolding only. The structure, tooling and shared types exist; the product logic does not.

**Built**

- pnpm workspace, TypeScript build and vitest wired up in every package
- `packages/core`: zod schemas and types for Charter, Card, Intent, Decision
- Database schema and first migration: `charters`, `cards`, `intents`, `decisions`, `approvals`. `decisions` is append-only, enforced by database triggers
- API: `GET /health` (checks the database), and route files for charter, cards, decisions and approvals that validate their input and then answer `501 Not Implemented`
- API: `completeJson(schema, prompt)` LLM wrapper with one provider (Anthropic)
- Worker: connects to the database, logs `worker tick` every `WORKER_INTERVAL_MS`, shuts down on SIGINT/SIGTERM
- Web: home page with live API health, shared navigation, empty `/wallet`, `/teach`, `/activity` pages
- Contracts: Hardhat configured for Hedera testnet; `AlterWallet.sol` is an empty stub with the intended interface in comments
- Docker Compose for postgres, api, worker and web

**Not built yet**

- `evaluate()` (throws "not implemented")
- The smart wallet contract's logic, its tests and its deployment
- Any trading: price watching, intents, SaucerSwap swaps
- HCS logging and the two scripts in `scripts/` (placeholders)
- All API route handlers and all real UI screens
- Turning the owner's text into a card with the LLM
- Authentication

**Verified**

- `docker compose up` starts all services; `/health` returns ok and the home page shows the API as healthy (checked 2026-12-05).

**Known limits**

- Hardhat does not run directly on the development machine: its Windows Application Control policy blocks Hardhat's native binary. `AlterWallet.sol` compiles with Hardhat inside a Linux container, so contract work has to run in Docker.
- Open items from the setup check are in [STEP0_REPORT.md](STEP0_REPORT.md).

## AI usage

See [AI_USAGE.md](AI_USAGE.md).

## License

TBD
