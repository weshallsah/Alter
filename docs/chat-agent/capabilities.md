# Capability map (stage 2)

One row per thing the owner can do in the app (every route in `apps/api/src/routes`), and what the chat does for it today.
Autonomy column is the proposed `policy.ts` verdict: **read** runs freely, **auto** runs without a tap when inside the rules,
**tap** needs one Confirm in a block, **sign** needs the owner's wallet.

| Owner ask | Route | Chat today | Gap | Autonomy |
|---|---|---|---|---|
| Show my cards | GET /cards | `read_cards` | – | read |
| Why did the agent do X | GET /decisions | `read_decisions` | – | read |
| Show my Charter | GET /charter | `read_charter`, `show_charter` | – | read |
| Show my vault | GET /me, /wallet | `read_vault`, `show_vault` | – | read |
| Replay a card | habits replay | `read_replay` | – | read |
| What did the agent do today | GET /activity, /agent/events | none | **new `read_activity`** | read |
| Agent summary, counts, errors | GET /agent/summary | none | **new `read_agent_summary`** | read |
| Is it running, is the app healthy | GET /status | none | **new `read_status`** | read |
| Network (testnet, prices) | GET /network | none | **new `read_network`** (prices only if the route has them) | read |
| Who am I, wallet and balance | GET /me, /wallet | partly (vault only) | **new `read_wallet`** | read |
| Alter's suggestions | GET /suggestions | `suggest` chips only | **new `read_suggestions`** | read |
| Accept a suggestion | POST /suggestions/:id/accept | none | **new `show_suggestion`** block (accept may need a token-allow signature) | tap, then sign if token not allowed |
| Dismiss a suggestion | POST /suggestions/:id/dismiss | none | **new command `dismiss_suggestion`** | auto (explicit words) |
| Make a card | POST /cards/compile, /cards | `show_make_card` | – | tap (Arm) |
| Find habits, arm or reject | GET /habits, POST /habits/arm, /reject | `show_habits` | – | tap |
| Pause or resume a card | PATCH /cards/:id/status | `prepare_command` pause_card, arm_card | runs as a block today | auto (explicit words) |
| Delete a card | POST /cards/:id/delete | none | **new command `delete_card`** | auto (explicit words, says which) |
| Change a card's numbers | none (no edit route) | none | **needs a route**: reuse compile with the old card's text, then create the new card and delete the old one in one command | tap (new card is armed) |
| Deposit or withdraw | vault calls | `show_funds` | – | sign |
| Buy or sell now | POST /trade/prepare, /trade/orders | `show_trade` | – | **auto inside Charter**, else tap, else sign |
| Approvals: list | GET /approvals | `show_approvals` | – | read |
| Approvals: decline | POST /approvals/:id (approved false) | block only | **new command `decline_approval`** (pick by description, ask when 2 match) | auto (explicit words) |
| Approvals: sign | POST /approvals/:id (approved true) | block only | stays a block; needs a wallet signature | sign |
| Set limits | POST /charter/prepare, /charter | `prepare_command` set_limits | – | sign |
| Allow or ban a token | POST /charter | allow, disallow only | **add `ban_token`, `unban_token`** | sign |
| Max slippage | POST /charter (`maxSlippageBps`) | `show_charter` only | **add `set_slippage`** | sign |
| Pause or resume the whole agent | vault call | `prepare_command` | – | sign |
| Revoke or restore the agent key | POST /wallet/agent, /revoke, /confirm | in `show_vault` | – | sign |
| Create a vault | POST /vault, /vault/upgrade | setup inside blocks | – | sign |
| Sign out | POST /auth/logout | none | **out of scope** (a button; the model cannot sign anyone out) | – |
| Help, what can you do | – | `suggest` | – | read |
| Several asks in one message | – | by luck | **plan loop** (stage 5) | per step |
| Market prices, news, advice | – | refuses | stays out of scope | – |

## What the gaps add up to
- 7 new read tools: `read_activity`, `read_agent_summary`, `read_status`, `read_network`, `read_wallet`, `read_suggestions`, plus `show_suggestion` as a block.
- 6 new commands: `dismiss_suggestion`, `delete_card`, `decline_approval`, `ban_token`, `unban_token`, `set_slippage`.
- 1 route to add: card edit (new numbers on an existing card).
- 1 policy: `policy.ts` decides `auto` / `tap` / `sign` / `refuse` for every tool call. Only in-Charter trades and explicit card or approval or suggestion actions can be `auto`.

## Questions for the owner (the "none yet" rows)
1. Card edit: OK to build it as "make the new card, delete the old one" (no new route), or do you want a real edit route?
2. Auto-run on decline, delete, pause, dismiss: only when the owner's words name the target and the action. OK?
3. Sign out stays out of scope. OK?
