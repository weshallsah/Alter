# Base Builder Codes (ERC-8021)

A Builder Code is a short string such as `bc_b7k3p9da` that identifies an app on Base. The app appends it to the end of a transaction's calldata (an ERC-8021 data suffix, ending in `0x80218021802180218021802180218021`). Contracts ignore the extra trailing bytes, and Base can attribute the transaction to the app.

Attribution is analytics only: it changes nothing about what a transaction does, costs a few bytes of calldata, and the Base dashboards that show it cover Base mainnet only. Sepolia transactions carry the suffix too, which is how you can test it.

## What Alter attributes

Every transaction the app sends to the vault or a token:

- the agent's trades, sent by the worker (`makeWalletClient` in `packages/chain/src/wallet.ts`),
- the owner's vault and token transactions signed in the browser (`execute` in `apps/web/lib/wallet/injected-backend.ts`),
- `scripts/market-mover.ts` and the vault calls of `scripts/base-smoke-owner.ts`.

Never contract deployments: trailing bytes would be read as part of the constructor arguments. `deploy` in the web backend and `deployWallet` in `@alter/chain` send no suffix, and tests assert it.

With no code set, nothing changes: calldata is byte-identical to before.

## Get a code

The app owner registers it at https://dashboard.base.org (Settings, Project Settings, Builder Code). Onchain minting is paused, so a code that is not registered onchain is fine for now. Do not make one up: use the string the dashboard shows.

## Configure it

| Variable | Used by |
| --- | --- |
| `BUILDER_CODE` | worker, scripts (and the API, if it ever signs) |
| `NEXT_PUBLIC_BUILDER_CODE` | web, inlined at build time (a docker build arg, see `deploy/web.Dockerfile`) |

Both are empty in `.env.example`. A value that is not 3 to 64 characters of `A-Z a-z 0-9 _ -` is ignored. In `docker-compose.yml` the worker gets `BUILDER_CODE`, and the web build gets `NEXT_PUBLIC_BUILDER_CODE` (falling back to `BUILDER_CODE`).

The helpers are in `packages/chain/src/builder-code.ts`: `builderDataSuffix(code)` returns the suffix (or `undefined`) and `readBuilderCode(inputData)` reads a code back out of calldata. The web app imports that file by relative path because `@alter/chain`'s index is not browser-bundleable.

## Verify on Sepolia

1. Open the transaction on https://sepolia.basescan.org, click "Click to show more", and look at "Input Data" (view as Original). The hex must end in `...0b0080218021802180218021802180218021` preceded by the ASCII of your code (`62635f...` is `bc_...`).
2. Or paste the input into https://builder-code-checker.vercel.app/ .
3. Or in code: `readBuilderCode(tx.input)` from `@alter/chain` returns the code, or `undefined`.

For the documented example, `bc_b7k3p9da` gives the suffix `0x62635f62376b33703964610b0080218021802180218021802180218021`.
