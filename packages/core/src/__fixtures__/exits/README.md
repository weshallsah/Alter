# Exit-plan fixtures (real data)

Vault `0x1dcb27a8fbbca3d5063ae59af2c9771dbd3c768d`, Base Sepolia (chain 84532). The only vault in `vault_events`.

| File | What |
|---|---|
| `vault-1dcb-events.json` | Every `vault_events` row for this vault, ordered by `block_number, log_index`: 67 rows (3 `allowed`, 48 `swapped`, 16 `sold`), blocks 70,832,332 to 70,898,184. Shape `{blockNumber, logIndex, txHash, kind, args}`. |
| `tokens.json` | tAAPL, tTSLA, tNVDA address (lower case), decimals (8), pair, from `docs/base/deployed.json`. |
| `balances.json` | On-chain `balanceOf(vault)` per token and the vault's ETH balance (wei) at block **70,898,888**, read via `https://sepolia.base.org`. |
| `expected.json` | Hand-worked numbers per token (below). |

## `args` fields (all amounts are decimal strings)

- `swapped` (buy): `amountIn` = ETH spent, wei; `amountOut` = token received, raw units (8 decimals); `tokenOut` (checksummed address); `caller`; `byOwner`.
- `sold`: `amountIn` = token sold, raw units; `ethOut` = ETH received, wei; `tokenIn`; `caller`; `byOwner`.
- `allowed`: `token`, `allowed` (bool).

Addresses in `args` are checksummed; match tokens case-insensitively.

## Method

Worked by an independent scratch script (no repo code), per token, in chain order:

1. Each `swapped` adds a lot `{units: amountOut, costWei: amountIn}`.
2. Each `sold` removes `amountIn` units FIFO from the oldest lots. The cost taken from a partly used lot is `floor(lot.costWei × take ÷ lot.units)`; that amount is subtracted from the lot, so the remaining cost never drifts. Realised gain = `ethOut − cost taken` (wei; can be negative).
3. `heldRaw` = sum of the remaining lots. `avgCostEth` = `floor(remainingCostWei × 10^8 ÷ heldRaw)` wei per whole token, written with 18 decimals (`avgCostWeiPerWhole` is the same number as an integer).
4. Sell share = `amountIn ÷ held just before that sell`, running holding, all sells. Stored as percent truncated to 4 decimals (`floor(amountIn × 10^6 ÷ heldBefore) ÷ 10^4`). `usualSellPct` = median of the shares (mean of the two middle values for an even count).
5. Compare `heldRaw` with the on-chain balance: `equal`, `balance greater by N` (N = `unknownCostUnits`), or `balance smaller by N` (fail closed). `knownLotsUnits` = min(heldRaw, balance).

## Results at block 70,898,888

| Token | Buys | Sells | heldRaw | avgCostEth | balance | mismatch | sellShares (%) | usualSellPct |
|---|---|---|---|---|---|---|---|---|
| tAAPL | 19 | 6 | 1,152,231 | 7.552116674738930908 | 1,152,231 | equal | 24.9999, 24.9999, 25, 25, 24.9999, 24.9999 | 24.9999 |
| tNVDA | 17 | 7 | 248,326 | 21.948065232803370972 | 248,326 | equal | 24.999, 24.9997, 24.9998, 24.9999, 24.9998, 24.9998, 24.9999 | 24.9998 |
| tTSLA | 12 | 3 | 3,504,170 | 2.693312634313910455 | 3,504,170 | equal | 24.9999, 25, 24.9999 | 24.9999 |

Vault ETH balance: 842,021,621,648,809,673 wei (0.8420 ETH).

## Surprises

- **16 sells, not 15**, and **tAAPL has 6 sells, not one.** Sample job 1 ("tAAPL: many buys, one sell") does not match this vault; tTSLA has exactly 3 sells (455,333, 341,500, 260,869 units) as the harness says.
- Every sell is ~25% of the holding (24.999% to 25%): all were made by the same 25% sell habit. The median is therefore ~25% for every token; a test cannot tell a median from a mean or a first-sell share with this data.
- All 64 trades have `byOwner: false` and the same `caller` `0x05A1…2842` (the agent key). No owner trades.
- No `TokenWithdrawn` rows (the scan does not store them yet) and no deposits: FIFO held equals the on-chain balance for all three tokens, so `unknownCostUnits` is 0 and no Sold event sells units never bought here. The unknown-cost and balance-smaller branches need synthetic fixtures.
- Realised gain is negative on 3 sells (tAAPL 358,371 units: −266,085,714,919,730 wei; tNVDA 72,572: −363,307,852,310,847; tTSLA 260,869: −205,996,666,643,492).
- The fixture is a snapshot: if the habit trades again, the live vault drifts from these numbers. Tests must read the JSON, not the chain.
