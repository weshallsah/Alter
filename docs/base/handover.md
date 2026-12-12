# Base port handover

Branch `base` (from `feat/market-makers` at `ae4bd24`). First commit `fa7c99d` "Base port: work in progress" holds everything the earlier session left uncommitted. Written 2026-12-12 ~01:00 IST from the diff, the test runs and `grep`; things not checked are marked **unverified**.

## Owner model (corrected; the code still assumes the old one in places)
The owner is **not a static key**. The owner connects an **injected browser wallet** (MetaMask / Coinbase Wallet), the app asks it to switch to Base Sepolia (84532) and refuses other chains, and the owner signs vault creation, deposit, withdraw, limits, allowlist, ownerSwap/ownerSell approvals, revoke and restore there. No WalletConnect. *Superseded by owner instruction 2026-12-12: the owner may connect any wallet, from the browser (EIP-6963) or through WalletConnect (`@walletconnect/ethereum-provider`, needs `NEXT_PUBLIC_WC_PROJECT_ID`); the same Base Sepolia, account and Builder Code guards apply and the app still never holds an owner key.* A throwaway in-memory test owner is allowed only for the scripted smoke test (dev only, never written to disk). Static keys that remain: agent (worker), deployer of test stocks and pools, market mover (the last two are testnet-demo only). `OWNER_KEY` / `OWNER_ADDRESS` are already removed from `.env.base`.

## Verified on this branch (2026-12-12)
- `pnpm -r test` per package: core 149, chain 94, db 30, web 292, api 271, worker 88 passed (all green). `contracts` skipped by pnpm (Hardhat native binding missing on Windows).
- `sh contracts/docker.sh test`: **40 passing (40 solidity)**.
- `pnpm -r build --filter '!@alter/contracts'`: core, chain, db, api, worker and web (Next.js) build; **`scripts` fails** (see below).
- Generated `VAULT_BYTECODE` equals the Hardhat artifact of the working-tree `AlterVault.sol` (6150 bytes, identical). `walletAbi` has no item the contract lacks, but is missing `spentDay` and events `Deposited`, `LimitsSet`, `PausedSet`, `TokenWithdrawn`, `Withdrawn` (not mismatches; regenerate in step 2 if wanted).
- `.env.base` is git-ignored (`.gitignore:2 .env.*`), was not staged, and none of the three static key values appears in the commit.
- Note: `contracts/docker.sh` runs `npm install` inside the mounted folder and bumps `contracts/package.json` (hardhat ^3.25.0, @types/node ^22.20.8). Revert with `git checkout -- contracts/package.json` after each run.

## Done (appears complete, tests green)
- **core**: ETH units, lowercase 0x address ids, `CARD_MIN_SIZE_ETH = 0.00005`, `APPROVAL_LIFE_MS = 30 min`, gas caps (`CALL_GAS_CAPS`), hedera/HCS schemas removed. `evaluate()` and `matchCard()` were not to be changed.
- **chain** (viem): `env.ts`, `market.ts`, `tokens.ts`, `wallet.ts`, `logs.ts` (chunked `getLogs`), `event-store.ts`, `vault-events.ts`, `history.ts`, `prices.ts`, `units.ts`, `stocks.ts`, `auth.ts` (EIP-191), `transactions.ts` (receipts). `@hashgraph/sdk` is gone from chain, api, web and worker.
- **db**: migrations `0018_base.sql` and `0019_vault_events.sql`, `vault-store.ts`.
- **worker**: tick, intent, orders and approvals-as-rows on Base, no `hcs.ts`; fee budget in ETH.
- **api**: routes ported to Base; web: components ported and Hedera wording removed from apps/packages (remaining Hedera text is only in the db migration files and tests, which is expected).
- **contracts**: `AlterVault.sol` is the Base port (Uniswap V2 `IV2Router`, no HTS); frozen. `TestStock.sol` is new.

## Half done
- **scripts/** (does not build): Hedera-era scripts still import removed exports: `create-topic.ts`, `deploy-wallet.ts`, `fund.ts`, `gate-run.ts`, `gate.ts`, `habit-study.ts`, `market-mover.ts`, `market-sim.ts`, `mover-lib.ts`, `seed-history.ts`, `schedule-check.ts`, `wallet-smoke.ts`, `demo-seed.ts` (about 90 type errors). `scripts/package.json` still lists `@hashgraph/sdk`. They should be deleted or ported. The Base scripts are `base-deploy.ts`, `base-smoke.ts`, `base-verify.ts`, `test-stock-bytecode.ts`; `base-deploy.ts` has one type error at line 204.
- **Web wallet**: `apps/web/lib/wallet/walletconnect.ts` is a stub that always fails; `dev-backend.ts` / `dev-signer-server.ts` / `app/api/dev-signer/route.ts` are the only working signer and read `OWNER_KEY` / `DEV_SIGNER_KEY`.
- **Not run**: the web e2e specs, Docker Compose stack, the chat e2e, and a real chain call. Whether unported pages are hidden is **unverified** (pages exist: activity, agent, approvals, charter, chat, dashboard, habits, log, wallet).

## Still assumes a static owner key or a server-deployed vault (must change)
- `apps/api/src/chain.ts` (`deployVaultWithAgent`, `missingDeployEnv`, `deployEnv`) and `apps/api/src/routes/vault.ts` (`deployAndSave`, `deployAttempts`, daily deploy budget): the api deploys the vault with `DEPLOYER_KEY` / `AGENT_KEY`. New model: the owner's wallet deploys it (constructor takes `owner_`, so the contract needs no change); the api should only record a vault the owner reports and verify it on chain (owner, agent, router, weth).
- `packages/chain/src/vault.ts`: `deployerOf`, `deployVaultWithAgent`, `missingDeployEnv`.
- `apps/web/app/api/dev-signer/route.ts` and `apps/web/lib/wallet/dev-signer-server.ts`: `DEV_SIGNER_KEY ?? OWNER_KEY`.
- `scripts/base-deploy.ts` (reads `OWNER_ADDRESS`, `OWNER_KEY`, deploys the vault and does the owner's allowlist/deposit calls from the owner key), `scripts/base-verify.ts` (`OWNER_ADDRESS`).
- `contracts/hardhat.config.ts` (`configVariable("OWNER_KEY")`), `.env.example` (`OWNER_KEY=`), `scripts/check-env.ts`.
- `docs/base/migration-spec.md` decisions 8 and 9 (dev signer with `OWNER_KEY`, "no browser wallet") are superseded by the owner model above.

## Not started
- Injected-wallet backend: connect, `wallet_switchEthereumChain` to 84532 (refuse other chains), `personal_sign` sign-in, `eth_sendTransaction`, and owner-signed vault creation in the browser.
- Throwaway test owner for the scripted run (in memory, dev only, funded about 0.01 ETH by the deployer).
- Step 6 deploy (test tokens, pools, vault) and step 7 smoke test: **no transaction has been sent on Base Sepolia**; the deployer, agent and market-mover wallets held 0 ETH when last checked (about 00:25 IST).
- README for Base, `docs/hedera/` move, disclaimers (test tokens are not real stocks; tokenized stocks only for eligible people outside the US; no investment advice).
- Section C (habit feedback, chat coverage, read-only MCP, X posts, Builder Codes).

## Decisions so far
- **Chain**: Base Sepolia only, id 84532; Uniswap V2 Router02 `0x1689E7B1F10000AE47eBfE339a4f69dECd19F602`, WETH `0x4200000000000000000000000000000000000006`, factory `0x7Ae58f10f7849cA6F5fB71b7f45CB416c9204b1e` (verified on chain 2026-12-11 per migration-spec); they live in env (`V2_ROUTER`, `WETH`, factory), not in code.
- **Units**: whole ETH as JS number / numeric(20,8) in cards, charter, db; wei (bigint) on chain; ids are lowercase 0x addresses (field names such as `ownerAccountId`, `tokenId` kept).
- **Limits** (`scripts/base-deploy.ts`): per-trade 0.0002 ETH, daily cap 0.002 ETH, vault deposit 0.005 ETH, pool seed 0.01 ETH each (`POOL_ETH`), `CARD_MIN_SIZE_ETH` 0.00005.
- **Gas caps** (`CALL_GAS_CAPS` in core): setLimits, setTokenAllowed, setPaused, setAgent, deposit, withdraw 100,000; withdrawToken, depositToken 150,000; ownerSwap and ownerSell 500,000. Worker fee budget `MAX_AGENT_GAS_ETH_PER_OWNER_DAY` default 0.002 ETH. Approvals expire after 30 minutes and stay bound to the exact (token, amountIn, minOut).
- **Log scanning**: `getLogsChunked` runs `eth_getLogs` in windows of 200 blocks (the public Base Sepolia RPC refuses more), 6 requests at a time, and narrows a window to the size a provider's error names; `BASE_LOGS_MAX_RANGE` raises it. History is rebuilt from the vault's `Swapped`/`Sold`/`TokenAllowedSet` events and pair `Sync` events.
- **Test tokens**: `TestStock.sol` as tAAPL, tNVDA, tTSLA named "Test AAPL (testnet, not a real stock)" etc., WETH pool each, price seeded near the mainnet reference using a Chainlink ETH/USD feed read; real tokenized-stock data comes from the Coinbase tokenized-stocks API (mainnet only).
- **Vault patch** (`docs/base/vault.patch`, +36/-57): `ISaucerSwapRouter` to `IV2Router`, HTS association removed, `whbar` to `weth`, `minHbarOut`/`hbarOut` to `minEthOut`/`ethOut`; constructor keeps the six arguments (`owner_`, agent, router, weth, per-trade limit, daily cap); `setTokenAllowed` only sets the flag. Frozen: the working-tree version is the one to keep.
- **Approvals**: a database row with `expiresAt`; approving means the owner's wallet sends `ownerSwap` (buy) or `ownerSell` (sell); no scheduled transaction, no consensus log.
- **Static keys**: only agent (worker), test-stock/pool deployer, market mover; say so in the README.
