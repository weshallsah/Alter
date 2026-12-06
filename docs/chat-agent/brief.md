# Brief: the Alter chat agent can do whatever the owner asks

Kind: **agent runtime** (code in `apps/api/src/routes/chat.ts` calls the Claude API; tools and blocks stay in that file's registry).

## The job
The owner uses all of Alter from the chat. Whatever they ask about the app (see it, change it, act on it), the agent
answers with the right read tool, block or action, and a short reply. Today it covers 5 read tools and 9 block or command
tools. Gaps found in the code, against the routes the app already has:

| App capability (route) | Chat today | Gap |
|---|---|---|
| Activity feed, agent events (`activity`, `agent-events`) | none | no read tool: "what did the agent do today?", "any errors?" |
| Status / health (`status`) | none | "is the agent running?" |
| Wallet / session (`wallet`, `auth`) | none | "which account am I signed in as?", wallet balance and tokens outside the vault |
| Suggestions (`suggestions`) | `suggest` is only chips | cannot read or accept Alter's own suggestions |
| Cards | read, make, pause, arm | cannot edit a card's numbers, reject or delete a card |
| Charter | show, `set_limits`, allow, disallow | no ban token, no max slippage change via command |
| Approvals | `show_approvals` | cannot decline or sign one by name ("decline the SAUCE one") |
| Several asks in one message | one at a time, by luck | no plan for "deposit 50, buy SAUCE, set a stop" |

## Who drives it
The signed-in owner of a vault, on Hedera testnet, in the web chat. Not a crypto engineer.

## Good output
- Every ask gets an action or a fact, never "I can't". If truly no tool exists, one honest sentence and a tappable alternative.
- Every fact cites a tool ref. No invented numbers. No profit or loss talk (existing rules stay).
- Multi-step asks run in order, each step a block or result, one short closing sentence.

## Autonomy (owner's choice: auto-run within the Charter)
- The agent may **execute without a tap**: trades inside the Charter (per-trade limit, daily cap, allowed token, not paused),
  using the agent key the vault already grants it. Reads always run.
- Stays **owner-signed in the wallet** (the agent has no key for these): deposit, withdraw, Charter changes, pause or resume the vault, allow or ban a token.
  Agent-local changes (edit, reject, arm or pause a card) may auto-run when the owner's words are explicit.
- Over a limit, paused, or token not allowed: never auto-run; fall back to the block or the signed path.
- Needs the owner's OK before building: this reverses the current prompt rule "owner taps Confirm on every trade".

## Human steps
Brief OK, stage map OK, and the owner's OK on the autonomy change. Everything else is automated and tested.

## Where it runs / cost
Windows 11 dev, Node 22, pnpm, vitest and the web e2e mock. Tests use the fake LLM, no API spend. Live model checks: at most 30
calls per dry-run round on the current chat model. Hosted API stays behind the proxy secret.

## Sample jobs (to prove it; drawn from `chat.test.ts` and `e2e/chat-trade.spec.ts`)
1. **"What did the agent do today, and is it healthy?"** Needs the new activity/status read tools. Expect: cited counts, no guesses.
2. **"Raise my per-trade limit to 5 HBAR, then buy 2 HBAR of SAUCE."** Two steps, the second depends on the first. Expect: set_limits block, then a trade that, once inside the Charter, runs without a tap.
3. **"Change my SAUCE card to 3% and decline the pending trade for it."** Card edit plus an approval action by description. Expect: the right card and approval picked, not a guess.

Out of scope: price advice, news, leaving the chat, profit talk, mainnet.
