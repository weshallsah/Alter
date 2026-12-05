"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Switch } from "@/components/switch";
import { api } from "@/lib/client";
import { exitFast, spring } from "@/lib/motion";
import type { CardRow } from "@/lib/types";
import { TokenLogo } from "./bits";

/** On/off for armed and paused cards (PATCH /cards/:id/status), with the switch held at its new value while it saves. */
export function useCardToggle(onChanged: () => void) {
  const [busy, setBusy] = useState<Record<string, "armed" | "paused">>({});
  const [error, setError] = useState<string | null>(null);

  async function set(card: CardRow, on: boolean) {
    const status = on ? "armed" : "paused";
    setBusy((b) => ({ ...b, [card.id]: status }));
    setError(null);
    try {
      await api(`/cards/${card.id}/status`, "PATCH", { status });
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy((b) => {
        const next = { ...b };
        delete next[card.id];
        return next;
      });
    }
  }

  const isOn = (card: CardRow) => (busy[card.id] ?? card.status) === "armed";
  const isBusy = (card: CardRow) => card.id in busy;
  return { set, isOn, isBusy, error };
}

/** Your armed and paused cards, each with its on/off switch. */
export function YourCards({ cards, onChanged }: { cards: CardRow[]; onChanged: () => void }) {
  const { set, isOn, isBusy, error } = useCardToggle(onChanged);
  const shown = cards.filter((c) => c.status === "armed" || c.status === "paused");
  if (shown.length === 0) return null;

  return (
    <section aria-labelledby="your-cards" className="mb-6">
      <h2 id="your-cards" className="mb-1 text-[13px] leading-4 text-sub">
        Your cards
      </h2>
      <ul>
        <AnimatePresence initial={false}>
          {shown.map((c) => {
            const on = isOn(c);
            return (
              <motion.li
                key={c.id}
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: spring }}
                exit={{ opacity: 0, transition: exitFast }}
                className="flex min-h-[60px] items-center gap-3 border-b border-hair py-2.5 last:border-b-0"
              >
                <TokenLogo symbol={c.tokenSymbol} size={24} />
                <p className="min-w-0 flex-1 text-[15px] leading-[1.35] tracking-[-0.01em] text-pretty text-ink">{c.sentence}</p>
                <span className="w-[52px] flex-none text-right text-[13px] text-sub">{on ? "On" : "Paused"}</span>
                <Switch checked={on} onChange={(v) => void set(c, v)} disabled={isBusy(c)} label={`${c.sentence} ${on ? "is on" : "is paused"}`} />
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      <p aria-live="polite" className="min-h-[18px] pt-1 text-[13px] leading-[18px] text-refuse">
        {error ?? ""}
      </p>
    </section>
  );
}
