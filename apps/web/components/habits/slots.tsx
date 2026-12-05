// Slots for work another merge brings. They render nothing until then; do not fill them with placeholder UI.

/** SLOT (teach a card): cards made from typed text. Owned by the coming Chat place; mount its entry point here. */
export function TeachCardSlot() {
  return null;
}

/** SLOT (card metrics): per-card CardMetrics and CardEvidence from GET /cards, for an armed card. */
export function CardMetricsSlot(_props: { cardId: string | null }) {
  return null;
}
