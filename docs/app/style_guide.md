# Style guide: the Alter app

Reference: Family (family.co) and Benji Taylor's "Family Values" essay (screens in `refs/`). We copy Family's
craft, never its content or look-alike components. Brand comes from the landing (`landing/`).

## What we take from Family

1. **Simplicity through gradual revelation.** The fundamentals are always in reach; everything else appears
   when it becomes relevant. One screen shows one thing.
2. **Trays.** Every transient action happens in a tray that grows out of the control that opened it:
   connect a wallet, arm a card, edit a number, sign an approval, change a limit, revoke the agent.
   - One piece of content or one action per tray.
   - Each step in a sequence has a different height, so progress is visible.
   - A title and one icon top-right: ✕ on the first step, ← on later steps; the icon morphs between the two.
   - Trays keep context: the screen stays visible behind them. A tray may grow into a full view for a long flow.
   - In dark mode trays take the dark palette.
3. **Fluidity.** Nothing teleports. A card that exists on two screens travels between them (shared layout).
   Tabs slide in the direction of the tab tapped. Button labels morph by shared letters
   ("Continue" → "Confirm", "Arm card" → "Armed"). Pending items move to where they will live
   (a signed approval flies to the Log).
4. **Delight, selectively.** One or two moments, not everywhere: the habit cards dealing out when history is
   read; the replay drawing itself; the gate in the approval tray.
5. **Big numbers, quiet chrome.** Large figures (balance, today's spend vs cap, match count), small grey labels,
   grouped lists with real token logos.

## Layout grammar (desktop first)

- **Top bar:** wordmark left; right: account chip (when connected), theme icon button, one pill
  ("Connect wallet" or the network name). Transparent on the page.
- **Left rail, the map:** six drawings stacked as navigation (the five landing parts + the telephone for Chat; the seismograph replaces the stone tablet for Activity). Each part is a
  place in the app; the current one is full colour, the others faded, exactly like the landing's focus state.
  | Part | Place | Holds |
  |---|---|---|
  | Wallet | Wallet | balance, deposit, withdraw, agent key, revoke |
  | Rule book | Habits | Learn and Prove: cards found in your history, replay, arm, edit, reject |
  | Telephone | Chat | talk to Alter: teach a card by typing, ask why it did something, tell it what to change |
  | Envelope | Approvals | Ask: scheduled transactions waiting for your signature |
  | Seismograph | Activity | the monitor: your agent's heartbeat, decisions over time, spend vs cap, prices with fires, network totals; the Log is a panel here |
  | Pool | Charter | limits, allowed and banned tokens, slippage, pause |
- **Centre:** one focused column, max 640px, generous top space, the place's title large. Activity is the one exception: a full-width panel grid.
- **Phone:** the rail becomes a bottom bar of the six small parts; trays become bottom sheets.

## Type

- Inter Tight only, three sizes for UI: 13px labels, 16px body, 28/44px titles; numbers 56px+ with tabular figures.
- IBM Plex Mono only for IDs, hashes and HashScan links (as on the landing's technical labels), never for prose.
- Sentence case everywhere. No eyebrow labels above titles.

## Colour

| Token | Light | Dark |
|---|---|---|
| bg | `#fbfaf6` | `#24412e` |
| ink | `#141414` | `#f1ead9` |
| text2 / sub / grey | `#303030` / `#6d6d6d` / `#8b8b8b` | `#e2dac8` / `#b5b19c` / `#8f9580` |
| hair | `#dedbd2` | `#355640` |
| accent | `#c4532a` (coral) | `#f4efe4` (cream, no orange in dark) |
| tray surface | `#ffffff` | `#2b4c36` |
- Outcome colours only for outcomes: allowed green, asked amber, refused red, muted, never as decoration.
- Part colours (light): wallet coral, book navy, envelope ochre, tablet green, pool blue. Dark: all cream.
- Light by default; theme switch is a quick 0.25s crossfade.

## Controls

- Apple-style: filled pill primary (accent), "Label ›" text link secondary, round icon buttons (30px) for
  theme, close and back. Press = scale .97. Hover only on pointer devices.
- Inputs: large, borderless on a tinted field, the number is the hero; unit beside it in grey.
- Hold to sign stays a pill that fills as you hold (from the landing).

## Motion

- Motion for React (`motion/react`) for layout, shared elements, trays and text morph; CSS for the rest.
- Springs with no bounce for UI (`{ type: "spring", duration: 0.35, bounce: 0 }`); trays 0.4s.
- Enter from scale .96 + opacity 0, never from 0. Exits faster than entries.
- Reduced motion: keep opacity, drop movement.
- Skeletons hold the final geometry; nothing jumps when data lands. Errors go in a reserved line inside the tray.

## Feedback

- Every chain action ends in a toast with a **View** link to HashScan.
- Pending states live where the result will appear (a spinner on the Log part while a schedule executes).

## Refuse

Template dashboards, three-panel grids, cards inside cards, chart widgets dropped on art, eyebrow labels,
mono prose, glows, gradients, coloured shadows, letter-tile logos, invented numbers, success confetti.

## Push past Family

- The map: navigation is our own drawing, so the app and the landing are one object.
- Prove is visual: the replay draws your real trades and the card's fires on the real price line, with the
  match count morphing as it draws.
