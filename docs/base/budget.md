# ETH budget (Base Sepolia, testnet ETH)

All gas figures are **estimates** unless marked "node estimate" (taken from `eth_estimateGas` on 2026-12-12; the token deploy figure came from the node, the rest are typical or the contract caps in `CALL_GAS_CAPS`). Nothing here has been sent.

Gas price: observed **0.006 gwei** (6,000,000 wei) on 2026-12-12. Base Sepolia is cheap, so gas is small next to the ETH that moves. A **stress column at 0.6 gwei (x100)** is given because the price moves and an L1 data fee is added per tx (not modelled).

Values in ETH. "Gas ETH" = gas x price.

## Deployer (key in `.env.base`), phase a: `scripts/base-deploy.ts`

| # | Tx | Est. gas | Value (ETH) | Gas ETH @0.006 gwei |
|---|----|----------|-------------|---------------------|
| 1-3 | deploy tAAPL, tNVDA, tTSLA (TestStock) | 3 x 530,000 (node estimate) | 0 | 0.0000095 |
| 4-6 | approve router, one per token | 3 x 50,000 | 0 | 0.0000009 |
| 7-9 | addLiquidityETH, one per token | 3 x 300,000 | 0.01 x 3 = 0.03 | 0.0000054 |
| 10 | transfer to agent | 21,000 | 0.01 | 0.0000001 |
| 11 | transfer to market mover | 21,000 | 0.02 | 0.0000001 |
| 12 | transfer to throwaway owner (`base-smoke-owner.ts`) | 21,000 | 0.008 (0.005 deposit + 0.003 gas) | 0.0000001 |
| | **Total** | **2,703,000** | **0.068** | **0.0000162** (stress 0.0016) |

Fund the deployer with **0.07 ETH** (0.068 + gas + margin). The 3x token supply left with the deployer is not ETH. Pool ETH is not lost: it is liquidity, withdrawable only by removing it from the pair (the LP tokens stay with the deployer).

## Agent (worker key): gas for trades

| Tx | Est. gas | Value | Gas ETH @0.006 gwei |
|----|----------|-------|---------------------|
| vault `swap` / `sell` by the agent (cap 500,000 each, ~250,000 typical), assume 10 trades | 10 x 300,000 = 3,000,000 | 0 (trades spend the vault's ETH, not the agent's) | 0.000018 (stress 0.0018) |

Funded **0.01 ETH** by the deployer. The worker's own fee budget `MAX_AGENT_GAS_ETH_PER_OWNER_DAY` defaults to 0.002 ETH per owner per day, which the stress case just fits.

## Market mover (key in `.env.base`): `scripts/market-mover.ts`

A 1% move on a 0.01 ETH pool needs about 0.00005 ETH of buying (constant product); 5% about 0.00025 ETH.

| Tx | Est. gas | Value | Gas ETH @0.006 gwei |
|----|----------|-------|---------------------|
| swapExactETHForTokens (price up), assume 6 | 6 x 200,000 | ~6 x 0.0001 = 0.0006 (2% each) | 0.0000072 |
| approve router + swapExactTokensForETH (price down), assume 4 | 4 x 250,000 | 0 (sells tokens it bought; ETH comes back) | 0.000006 |
| | **2,200,000** | **~0.0006 spent, mostly recovered on sells** | **0.0000132** (stress 0.0013) |

Funded **0.02 ETH** by the deployer: generous headroom; 0.005 would do for a demo.

## Throwaway test owner (in memory, funded by the deployer): `scripts/base-smoke-owner.ts`

| # | Tx | Est. gas | Value (ETH) | Gas ETH @0.006 gwei |
|---|----|----------|-------------|---------------------|
| 1 | deploy own AlterVault (6,150-byte bytecode) | 1,500,000 | 0 | 0.000009 |
| 2-4 | setTokenAllowed x 3 | 3 x 60,000 | 0 | 0.0000011 |
| 5 | deposit() | 50,000 | 0.005 | 0.0000003 |
| 6 | ownerSwap (cap 500,000, ~250,000 typical) of 0.0002 ETH | 300,000 | 0.0002 (from the vault, not the owner wallet) | 0.0000018 |
| | **Total** | **2,030,000** | **0.005 sent to the vault** | **0.0000122** (stress 0.0012) |

Received **0.008 ETH** (0.005 deposit + 0.003 gas headroom). Vault limits: per-trade 0.0002 ETH, daily cap 0.002 ETH.

## Summary

| Wallet | Funded with | Expected spend (gas, observed price) | Stress gas (x100) |
|--------|-------------|--------------------------------------|-------------------|
| Deployer | 0.07 (from a faucet) | 0.0000162 gas + 0.068 sent on | 0.0016 |
| Agent | 0.01 | 0.000018 | 0.0018 |
| Market mover | 0.02 | 0.0000132 gas + ~0.0006 swaps | 0.0013 |
| Throwaway owner | 0.008 | 0.0000122 gas + 0.005 into the vault | 0.0012 |
| **Faucet total needed** | **~0.07 ETH** | | |
