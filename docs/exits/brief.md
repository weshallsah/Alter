# Exit plan — brief

## The goal, in one line
For every stock the owner buys, Alter also suggests when to sell: take profit when the price is X% above what
they paid, and cut the loss when it is Y% below. Selling becomes a habit even for someone who has never sold.

## What it is
An **agent runtime change inside Alter**: core rules, worker, api and web. There is no new model call: the numbers come
from code.

## Why it's needed
- Alter finds a sell habit only when the owner has already sold the same stock at least 5 times after a rise
  (`packages/core/src/habits.ts`, `findHabit("sell")`). Most owners buy and never sell, so they only ever get buy
  suggestions.
- A card can fire only on a move **inside a time window** ("rises 3% within 4 h"). It cannot compare the price
  with **what the owner paid**, and a sell card cannot fire on a drop. That makes a real take-profit or stop-loss
  impossible today.
- The habits page and the chat words say "buys" only ("finds the buys it repeats", "bought at least 5
  times after a drop").

## What the owner gets
For each stock they hold, an **exit plan** made of two paired sell cards (the numbers below are examples):
- **Take profit**: "Sell 25% of your tAAPL when it is **4% above your average buy price** (0.0000107 ETH)."
- **Stop loss**: "Sell 25% of your tAAPL when it is **6% below your average buy price**."

They're shown in three places, each with Arm (both cards, or one of them), Change numbers and Dismiss:
1. **Habits page**: beside each buy habit, "…and sell it when…".
2. **Suggestions tile**: one exit plan for each held stock with no exit card yet.
3. **Chat**: "when should I sell tAAPL?" returns the plan with Arm.

## The rules (code, not the model)
- **What you paid**: the average cost of the units still held, matched first in first out from the vault's own
  trades. This is the same matching as `takeProfitPct` in habits.ts. It updates after every trade.
- **New card condition**: the price compared with average cost, ≥ +X% for take profit and ≤ −Y% for stop loss. It uses the
  pool's spot price, the same price the live cards use.
- **X and Y**:
  - Both come from the stock's typical move, measured on the prices Alter has, and the plan says how they
    were measured.
  - X is at least 1%, so a win beats the two pool fees of 0.3% each. Y is at least 2%.
  - When there are too few prices to measure, Alter uses fixed defaults (X 4%, Y 6%) and says so.
  - Alter never calls these numbers a forecast.
- **How much is sold**: the owner's usual share, the median share of the holding in their past sells of that
  stock. With no past sells, 25%. The owner can change it before arming.
- **One fire per crossing**: after a take profit sells, it fires again only once the price has dropped back under
  the line and then crossed it again. The stop loss works the same way the other way round. This stops it selling
  25% every few minutes while the price sits above the line.
- **If the price is already past a line** when Alter suggests the plan, it says so ("tNVDA is already 7% below
  what you paid: arming the stop loss sells 25% at once") and never arms quietly.
- **Every sell passes the Charter**: slippage, banned stocks and the existing sell checks. Sells need a vault
  that can sell (`SELLING_VAULT_VERSION`), as today.
- **No holding, no plan.** A sold-out stock gets no plan, and an armed exit card pauses itself.

## Sample jobs (real, from this vault's trades)
1. **tAAPL, many buys and one sell.** It has been bought repeatedly, from 0.00013 ETH up to 0.013 ETH.
   - Expected: an exit plan with the average cost, X and Y, and the sell share taken from the owner's past tAAPL
     sell.
   - Arming makes 2 cards. A move past the take-profit line sells exactly that share once.
2. **tTSLA, several sells.**
   - Expected: the sell share is the median of those sells, not 25%.
   - The Habits page shows the plan next to the tTSLA buy habit, if one is found.
3. **tNVDA, price already below the stop line**, or a stock that was fully sold.
   - Expected: below the stop line, the plan warns that the stop would sell at once.
   - Fully sold: no plan, and the plan in Suggestions disappears.

## Limits
- **Cost**: no LLM calls. It runs in the existing worker and api.
- **Runs on**: the Docker stack (Linux containers), developed on Windows.
- **Human gate**: nothing is armed without the owner tapping Arm. Charter changes still need a wallet signature.
- **Judges**: unit tests for cost basis, the new condition, one fire per crossing and the share rule. A reviewer
  agent scores the plan's wording and numbers on the 3 sample jobs. A live dry run on Base Sepolia uses the
  market mover.
