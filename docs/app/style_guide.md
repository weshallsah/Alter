# Style guide v2: a professional dashboard

Reference (creator, 2026-12-05): the "Novera" finance dashboard. It is a light dashboard with:
- a top bar of pill tabs;
- a grid of soft grey rounded tiles;
- big serif money figures;
- black pill buttons;
- pastel data colours (cyan, pink, purple, lime);
- round avatars;
- brand icons in black circles.

Match it as closely as the product allows. The old map rail, the line-art drawings and the coral accent are retired; v1 is in `style_guide_v1.md`.

## Layout grammar

**Frame**
- Page background is white.
- Content max width is 1440.
- Side padding is 40 on desktop and 16 on phone.

**Top bar** (height 88)
- Left: the landing wordmark, the ɒ glyph (bar and ring) plus "lter", 34px semibold sans, in ink (the landing's coral is not used in the app).
- Centre: pill tabs.
- Right:
  - round icon buttons: search, and a bell with a dot when approvals wait;
  - the account avatar (44px circle), which opens the account menu.

**Tabs (pills)**
- The tabs are Dashboard · Habits · Agent · Approvals · Chat · Charter.
- Active: black fill, white text. Inactive: `#F2F2F2` fill, black text.
- Height 48, padding 0 22, full radius, 15px medium.
- The active pill moves with a shared `layoutId`.
- Approvals shows a count.

**Grid**
- Desktop: 3 columns, gap 16, tiles of varying height.
- Phone: 1 column. The tabs become a horizontally scrolling pill row under the top bar.

**Tiles**
- `#F5F5F5` fill, radius 28, padding 28, no border, no shadow.
- Title: sans 22px medium, or serif 30px on feature tiles such as "Recent trades".
- Optional pill chip at top-right ("+ 12%", "77% used"): 1px ink outline, full radius, 15px.

**Feature tiles**
- They may take a pastel fill:
  - pink `#F9CCEF` for "Waits for you";
  - purple `#B58CFF` for the vault card.
- Their only decoration is large soft geometric shapes (overlapping circles and half-circles in a lighter tint).

**Money**
- Serif and tabular.
  - Hero: 56px.
  - Tile: 44px.
  - Card: 40px.
- USD comes first, with HBAR beneath in 15px grey sans (`$12.08`, then `82.4 HBAR`).
- The USD rate comes from the Hedera mirror's exchange-rate endpoint.

## Type
- **Sans:** Inter 400/500/600 for UI, labels and tables.
- **Serif:** Playfair Display 400/500, only for money figures and feature-tile titles.
- **Mono:** IBM Plex Mono, only in Advanced and the Agent console, for IDs and hashes.
- Labels are capitalised, in sentence case.

## Colour

| Token | Light | Dark |
|---|---|---|
| bg | #FFFFFF | #0E0E10 |
| tile | #F5F5F5 | #18181B |
| ink | #0A0A0A | #F5F5F5 |
| sub | #6B6B6B | #A1A1AA |
| line | #E7E7E7 | #27272A |
| primary (buttons, active tab) | #0A0A0A, white text | #F5F5F5, black text |
| cyan (line chart, allowed) | #22C9F2; area fill #CDEFFB fading to transparent | same |
| pink (asks) | #F6B8EA | same |
| purple (vault) | #B58CFF | same |
| lime (success highlight) | #E5FF3A | same |
| refuse | #FF6B6B | same |

No orange anywhere. No gradients, except the line chart's area fill fading to transparent, as in the reference.

## Components

**Buttons**
- Primary: black pill, height 56, 16px medium; full width inside tiles.
- Secondary: `#F2F2F2` pill.
- Destructive: black pill with red label.
- Icon button: 44px `#F2F2F2` circle with a 20px Phosphor icon.
- Add: 72px black circle with a white "+".

**Icons and avatars**
- Icons: Phosphor everywhere (`@phosphor-icons/react`).
- Tokens show real logos in 40px circles: HBAR, and SAUCE from SaucerSwap's token list. Unknown tokens get a black circle with a white Phosphor coin.
- Avatars: our own 3D clay characters in `public/avatars/` (`u00`–`u10.webp`), picked by a stable hash of the account ID, as 44px circles (also 32 and 28). The agent always uses `agent.webp`, wherever it speaks.

**Lists** ("Recent trades")
- Each row:
  - a 40px black-circle icon;
  - a title (16px medium) and a sub line (13px grey, date and time);
  - the amount right-aligned (16px medium, `-$1.02`).
- 20px gap between rows, no dividers.
- "View all" link at top-right.

**Charts**
- Line chart with a cyan area fill, and day labels under it.
- Bar charts with rounded tops (radius 8).
- Stacked bars with gaps between segments.
- Mini bars: the last bar saturated, the others at a 30% tint.
- Progress: thin vertical stripes, filled versus 30% tint.
- Legends: coloured dots with 13px labels.

**Vault card**
- Three coloured slivers (cyan, lime, pink) peek above a purple card with soft circles.
- On the card:
  - top-left: "Your vault" plus the short vault ID;
  - top-right: the Hedera mark;
  - bottom-left: the serif balance;
  - bottom-right: a small icon.
- A black "Deposit" pill sits under the card.

## Transaction states (every wallet signature)
1. **Review:** a modal with a plain summary (you spend, you get at least, fee in USD). The exact call is behind "Details".
2. **Waiting for wallet:** HashPack mark, a spinner ring and "Confirm in HashPack".
3. **Sending:** a progress line and "Sending to Hedera".
4. **Success:**
   - a lime check badge;
   - the amount in serif;
   - "View on HashScan".
   Add confetti only for first-time moments: vault created, first card armed, first trade.
5. **Error:**
   - a red cross badge and the plain reason;
   - "Try again", plus "View on HashScan" when there is a transaction.

## Motion
- Springs: `{type:"spring", duration:0.35, bounce:0}`.
- Tiles fade up 8px with a 40ms stagger on first load only.
- Numbers roll on change.
- Modals and menus: fade plus 0.98 scale, 180ms ease-out, from their trigger.
- Not allowed: blur-in, bounce, scale from 0, slide-in trays.
- Reduced motion keeps opacity only.

## Places

**Dashboard**
- Vault value (line chart, "+x%" chip).
- Today: spent against the daily cap, as mini bars.
- Daily cap: stripe progress, "x% used".
- Waits for you: a pink feature tile when approvals exist; otherwise "Alter is watching".
- Vault card, with Deposit and Withdraw.
- Recent trades.
- Decisions: stacked bars by hour or day (allowed, asked, refused).
- Your cards: one row per card with on/off, and "+" to add one.

**Habits**
- Read an account. Found habits appear as tiles.
- Detail view:
  - the replay chart tile;
  - count tiles;
  - Arm.

**Agent** (shown with Advanced on): the operations console.
- A live tick stream.
- A per-tick trace: read prices, check charter, decide, trade or ask, write HCS.
- Latency, mirror reads, gas spent, HCS writes.
- A per-card evaluation table.
- Every row links to HashScan.

**Approvals, Chat, Charter:** the same tile language.
