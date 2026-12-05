# STEP 0 Report: verification and setup

> note, 6 dec 2026: this is the day 0 report, kept as it was. the hedera prize text has since been read: alter is entered for smartest defi agent, and every "UNCONFIRMED" item below about the track is settled. the build went ahead, see the README.

Date: 2026-12-04. Testnet only. No keys or `.env` contents appear in this file.

## 1. Deadline and rules

**UNCONFIRMED.** Every ETHGlobal URL tried returned HTTP 403 to the fetcher, so no page body was read:

- https://ethglobal.com/events/agenticmarkets
- https://ethglobal.com/events/agenticmarkets/prizes
- https://ethglobal.com/events/agenticmarkets/rules
- https://ethglobal.com/events/agenticmarkets/info
- https://ethglobal.com/events/agenticmarkets/faq

| Item | Status |
|---|---|
| Submission deadline (timezone, IST conversion) | UNCONFIRMED |
| Fresh repo / commit history rule | UNCONFIRMED |
| Demo video length and format | UNCONFIRMED |
| AI-tool disclosure | UNCONFIRMED |
| Number of partner prizes allowed | UNCONFIRMED |

Nothing was filled from memory or other teams' repos. To close this: paste the page text (from a browser) into the chat.

## 2. Hedera track requirements

**UNCONFIRMED**, for the same reason (the prizes pages returned 403). The track name "Smartest DeFi Agent", its amount, its qualification requirements and any required tool (for example Hedera Agent Kit) are not verified.

## 3. Accounts

**BLOCKED.** There is no `.env` in the repo. See "What you need to create" in section 6. No accounts or balances were checked.

## 4. SaucerSwap (testnet)

Source for IDs: https://docs.saucerswap.finance/developers/contracts.md, section "Hedera testnet".

| Item | Value | Notes |
|---|---|---|
| V1 router (current) | `SaucerSwapV1RouterV3` 0.0.19264 | labelled "Current V1 router" |
| V1 factory | 0.0.9959 | |
| V2 swap router | `SaucerSwapV2SwapRouter` 0.0.1414040 | docs recommend V2 for new integrations |
| V2 quoter | 0.0.1390002 | |
| V2 factory | 0.0.1197038 | |
| WHBAR token | 0.0.15058 | WHBAR contract 0.0.15057 |
| WhbarHelper | 0.0.5286055 | docs say use this, never approve the WHBAR contract directly |
| EVM addresses | **UNCONFIRMED** | not given on the contracts page. They can be derived from the Hedera ID via the mirror node `/api/v1/contracts/{id}`. That is a derivation, not a doc statement. |

**Pool with liquidity.** Source: official testnet API https://test-api.saucerswap.finance/pools (and `/v2/pools`), read 2026-12-04.

- V1 pool `0.0.2656382`, HBAR / SAUCE: WHBAR `0.0.15058` and SAUCE `0.0.1183558`.
- Reserves: WHBAR 7,562,132,488,614 (8 decimals, about 75,621 HBAR) and SAUCE 4,281,420,419,275 (6 decimals, about 4,281,420 SAUCE).
- Price from reserves: about 0.01766 HBAR per SAUCE (about 56.6 SAUCE per HBAR). The API's own `price` field for SAUCE does not match the reserve ratio, so I trust the reserves.
- A V2 pool also exists: `0.0.2661057`, HBAR / SAUCE, fee 3000 (0.3%), liquidity 1800591628471.
- Liquidity is enough for a small test swap.

**Native HBAR handling (V1).** Source: https://docs.saucerswap.finance/developers/v1/swap/swap-hbar-for-tokens.md. The V1 router uses a payable call, `swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable`, and wraps HBAR internally. The first path element is the WHBAR token. The output token must be associated to the `to` account or the swap fails with `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT`. V2 HBAR swaps are described as exactInput/exactOutput multicalls with `refundETH`. I did not read that page, so V2 details are UNCONFIRMED.

**Test swap from MARKET_MOVER:** NOT DONE (no account). Transaction ID and HashScan link: none yet.

## 5. Answers to 4a, 4b, 4c

**4a. Scheduled contract call.** Yes. `ContractExecuteTransaction` is in the schedulable list. The maximum expiry is 62 days (5,356,800 seconds). Once submitted, a schedule cannot be modified. It can only be deleted (if an admin key was set) or left to expire. If the payer balance is insufficient at execution, the scheduled transaction fails while the schedule transaction itself succeeds.
Source: https://docs.hedera.com/learn/core-concepts/transactions/scheduled.md

**4b. Token association.** A contract must be associated with each HTS token before it can receive it. A transfer fails if the contract is not associated and has no open auto-association slot. Associate with `associateToken()` / `associateTokens()` (HIP-206) on the HTS system contract, or with a `TokenAssociateTransaction` in the SDKs. The vault must therefore associate with every token it will hold, including WHBAR and SAUCE. Whether contracts get auto-association slots by default is UNCONFIRMED. The system contract address (expected 0x167) was not shown in the fetched text, so it is UNCONFIRMED.
Sources: https://docs.hedera.com/evm/tokens.md and https://docs.hedera.com/evm/hedera-services/system-contracts/hts.md

**4c. JSON-RPC.** Testnet relay URL `https://testnet.hashio.io/api`, chain ID `296` (0x128). Hashio is "for development and testing purposes only" with restrictive rate limits. Hardhat and Foundry config syntax is not on those pages, so it is UNCONFIRMED. One more gotcha from the relay page: the relay uses 18 decimals for HBAR `value`, while `msg.value` inside the EVM is in tinybars (8 decimals).
Sources: https://docs.hedera.com/evm/tutorials/intermediate/json-rpc-connections/hashio.md and https://docs.hedera.com/hedera/core-concepts/smart-contracts/json-rpc-relay

## 6. Blockers and UNCONFIRMED

**Blockers**

1. **No `.env`, so no accounts.** Tasks 2 and the test swap in 3 are stopped, as instructed.
2. **ETHGlobal pages return 403** to the fetcher. Deadline, track details and rules need you to paste the text.
3. **Docker is not installed** in this shell (`docker: command not found`). `docker-compose.yml` is written but untested.

**What you need to create (I did not sign up or log in for you)**

1. Go to https://portal.hedera.com and create a **testnet** account profile.
2. Create three testnet accounts and fund each with test HBAR (the portal faucet gives some). Prefer ECDSA keys, since they work with the EVM JSON-RPC relay and Hardhat/Foundry.
3. Copy `.env.example` to `.env` and fill in:
   - `OWNER_ACCOUNT_ID`, `OWNER_PRIVATE_KEY`
   - `AGENT_ACCOUNT_ID`, `AGENT_PRIVATE_KEY`
   - `MARKET_MOVER_ACCOUNT_ID`, `MARKET_MOVER_PRIVATE_KEY`
   - `POSTGRES_PASSWORD`
4. Tell me when it is done. I will verify balances through the mirror node and report IDs and balances only.

**UNCONFIRMED list:** deadline and IST conversion; Hedera track names, amounts and requirements; required tools; all submission rules; testnet EVM addresses (doc-stated); HTS system contract address; contract auto-association rules; V2 HBAR swap details; Hardhat/Foundry config syntax.

## 7. Go / no-go for Step 1 (vault contract)

**Conditional NO-GO.** The technical path is clear (V1 router 0.0.19264 with a live HBAR/SAUCE pool, scheduling is possible, RPC and chain ID are known), but the accounts are missing and the Hedera track requirements are unverified, so a vault could be built to the wrong spec. Unblock with the accounts and the pasted prize and rules text.

## 8. Update, 2026-12-05: what the build has since verified on testnet

Sections 1 and 2 (deadline, rules, track requirements) are **still UNCONFIRMED**. The items below were open above and are now settled by a test on testnet, not by documentation.

| Item | Result | Evidence |
|---|---|---|
| Accounts | Owner 0.0.11722872, agent 0.0.11733148, market mover 0.0.11733146, all ECDSA with an EVM alias | `scripts/check-env.ts` |
| V1 router EVM address | `0x0000000000000000000000000000000000004b40` for 0.0.19264 | mirror node `/api/v1/contracts/0.0.19264` |
| HBAR/SAUCE V1 pair | 0.0.2656382 = `0xfe7cc3ceb7b1128bfc3889184e2d5561bf74bfb3`; token0 is WHBAR. It does not answer calls at its long-zero address; the EVM address must be used. Found at runtime with `factory.getPair`. | mirror node contract call |
| Price source | `getReserves()` on the pair and `getAmountsOut()` on the router, called through the mirror node's `/api/v1/contracts/call` (no key, no fee) | `packages/chain/src/market.ts` |
| HTS system contract address | `0x167`. A contract can associate itself by calling `associateToken(address(this), token)`; response code 22 is success | `setTokenAllowed` during `deploy-wallet` |
| Contract auto-association | Not relied on. The wallet associates explicitly when a token is allowed | – |
| HBAR swap through a contract | `swapExactETHForTokens{value: tinybars}` from the wallet works; `msg.value` and `address.balance` are in tinybars | https://hashscan.io/testnet/transaction/0.0.11733148@1796414675.430767526 |
| Scheduled contract call (4a) | Works. An agent-created `ScheduleCreate` wrapping `ownerSwap()` with the owner as payer runs only after the owner's `ScheduleSign`, with the owner as `msg.sender` | `scripts/schedule-check.ts`, schedule 0.0.11734206 |
| Deploying the contract | `ContractCreateFlow` in the SDK failed with `INSUFFICIENT_TX_FEE` on its file append. Deploying through the JSON-RPC relay (Hashio, chain 296) with viem works | `packages/chain/src/wallet.ts` |
| SDK gotchas | `Client.setDefaultMaxTransactionFee` rejects values above about 21 HBAR (32-bit overflow); `ScheduleCreateTransaction.setPayerAccountId` needs an `AccountId`, not a string | found while building |
| Hardhat config | Hardhat 3 with built-in Solidity tests; runs in Docker on this machine | `contracts/docker.sh` |
| Docker | Installed and working (27.1.1) | `docker compose up --build` |

## 9. Update, 2026-12-05: vault redeployed as `AlterVault` (final build, Phase A)

The contract was renamed from `AlterWallet` to `AlterVault` (same code, 27 Solidity tests pass) and deployed again, so the repo and the chain agree.

| Item | Result | Evidence |
|---|---|---|
| Vault | 0.0.11740560 (`0xfbff1593c17a33320c6e6e39de545fc5e38f265a`), per-trade limit 2 HBAR, daily cap 10 HBAR, SAUCE allowed and associated, 15 HBAR deposited | https://hashscan.io/testnet/contract/0.0.11740560 |
| One real swap through the vault, signed by the agent | SUCCESS, 1 HBAR for 55.591488 SAUCE | https://hashscan.io/testnet/transaction/0.0.11733148@1796449923.778008742 |
| An over-limit call | CONTRACT_REVERT_EXECUTED, `OverPerTradeLimit(200000001, 200000000)` | https://hashscan.io/testnet/transaction/0.0.11733148@1796449927.042285540 |
| Earlier deployment | 0.0.11734061; its 4 HBAR were withdrawn to the owner, its SAUCE was left in it | – |
