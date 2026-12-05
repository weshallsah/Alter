# Gate run (Phase F)

Written by `scripts/gate-run.ts`. Real Hedera testnet transactions; the price drops are staged by the market-mover account.

## 2026-12-04T22:10:36.678Z: PASS

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "Over 28 minutes, you made 16 trades buying SAUCE after its price fell about 0.5% within 1 minute, usually spending 1 HBAR each time, roughly every 1.5 minutes."
- PASS  3. replay: would have fired 18 times: 16 matched real trades, 2 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card 15fb8718 is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796421973.074391137
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #21 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- PASS  6. a larger move creates a scheduled transaction: verdict ask, schedule 0.0.11735583, https://hashscan.io/testnet/schedule/0.0.11735583
- PASS  6. it has not run before the owner signs: executed: no
- PASS  6. it runs when the owner signs: path scheduled, SUCCESS, executed at 1796422110.885721096
- PASS  7. a banned-token intent is refused: verdict refuse, failed check token_banned, no transaction sent

## 2026-12-04T22:29:34.163Z: FAIL

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "In 16 trades over 28 minutes you bought SAUCE after it fell about 0.5% within 1 minute, usually with 1 HBAR, about every 1.5 minutes."
- PASS  3. replay: would have fired 16 times: 16 matched real trades, 0 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card 5a438ced is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796423241.375639546
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #27 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- FAIL  run stopped: mirror node GET /api/v1/schedules/0.0.11735835: HTTP 404
- FAIL  cleanup, return the pool price: transaction 0.0.11733146@1796423366.774860224 failed precheck with status INSUFFICIENT_PAYER_BALANCE against node account id 0.0.6

## 2026-12-04T22:35:49.290Z: PASS

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "In 16 trades over 28 minutes you bought SAUCE after it fell about 0.5% within 1 minute, usually with 1 HBAR, about every 1.5 minutes."
- PASS  3. replay: would have fired 16 times: 16 matched real trades, 0 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card b075ee65 is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796423477.255423630
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #30 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- PASS  6. a larger move creates a scheduled transaction: verdict ask, schedule 0.0.11735887, https://hashscan.io/testnet/schedule/0.0.11735887
- PASS  6. it has not run before the owner signs: executed: no
- PASS  6. it runs when the owner signs: path scheduled, SUCCESS, executed at 1796423614.296853833
- PASS  7. a banned-token intent is refused: verdict refuse, failed check token_banned, no transaction sent

## 2026-12-04T22:51:59.705Z: FAIL

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "You bought SAUCE 16 times in 28 minutes, each after a drop of about 0.5% within 1 minute, usually with 1 HBAR and about 1.5 minutes apart."
- PASS  3. replay: would have fired 16 times: 16 matched real trades, 0 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card 02026d2e is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796424447.206792020
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #36 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- FAIL  6. a larger move creates a scheduled transaction: verdict refuse, schedule none (fallback path), https://hashscan.io/testnet/schedule/null
- FAIL  6. it has not run before the owner signs: no schedule
- PASS  7. a banned-token intent is refused: verdict refuse, failed check token_banned, no transaction sent

## 2026-12-04T22:57:35.604Z: PASS

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "You bought SAUCE 16 times in 28 minutes, each after a drop of about 0.5% within 1 minute, usually with 1 HBAR and about 1.5 minutes apart."
- PASS  3. replay: would have fired 16 times: 16 matched real trades, 0 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card b352a971 is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796424781.560622725
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #42 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- PASS  6. a larger move creates a scheduled transaction: verdict ask, schedule 0.0.11736081, https://hashscan.io/testnet/schedule/0.0.11736081
- PASS  6. it has not run before the owner signs: executed: no
- PASS  6. it runs when the owner signs: path scheduled, SUCCESS, executed at 1796424919.382162063
- PASS  7. a banned-token intent is refused: verdict refuse, failed check token_banned, no transaction sent

## 2026-12-05T09:28:40.333Z: PASS

Vault: AlterVault 0.0.11740560 (0xfbff1593c17a33320c6e6e39de545fc5e38f265a)

- PASS  1. read history: 20 owner swaps from the mirror node (live), 20 of them seeded demo data
- PASS  2. extract habits: 1 habit(s). "You bought SAUCE 16 times in 28 minutes, each after a drop of about 0.5% within 1 minute, usually with 1 HBAR and about 1.5 minutes apart."
- PASS  3. replay: would have fired 16 times: 16 matched real trades, 0 extra, 4 of 20 real trades missed
- PASS  4. arm a card: card f9e583c3 is armed: When SAUCE falls 0.4% or more within 1 minute, buy SAUCE with 1 HBAR, at most once a minute.
- PASS  5. a price drop triggers a real swap: verdict allow, SUCCESS, https://hashscan.io/testnet/transaction/0.0.11733148@1796462651.932624410
- PASS  5. the HCS entry carries the habit's evidence hash: HCS #48 evidenceHash 045e84583409e3ed..., habit 045e84583409e3ed...
- PASS  6. a larger move creates a scheduled transaction: verdict ask, schedule 0.0.11743117, https://hashscan.io/testnet/schedule/0.0.11743117
- PASS  6. it has not run before the owner signs: executed: no
- PASS  6. it runs when the owner signs: path scheduled, SUCCESS, executed at 1796462786.308948009
- PASS  7. a banned-token intent is refused: verdict refuse, failed check token_banned, no transaction sent
