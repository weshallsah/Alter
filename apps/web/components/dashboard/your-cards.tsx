"use client";

import { Plus } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { Switch } from "@/components/switch";
import { Loading } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { exitFast, spring } from "@/lib/motion";
import type { CardRow } from "@/lib/types";
import { RowSkeleton, TokenMark } from "./rows";
import { Tile, TileHead } from "./tile";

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

/** Your armed and paused cards, one row each with its on/off switch; "+" finds a habit to add. */
export function CardsTile({
  index = 0,
  cards,
  error,
  refresh,
  addHref = "/habits",
  onAdd,
  adding = false,
  className,
}: {
  index?: number;
  /** Null while loading. */
  cards: CardRow[] | null;
  error?: string | null;
  refresh: () => void;
  /** Where "+" goes; left out (null) on Habits itself. */
  addHref?: string | null;
  /** With no addHref: "+" opens "Make your own card" in place instead. */
  onAdd?: () => void;
  adding?: boolean;
  className?: string;
}) {
  const toggle = useCardToggle(refresh);
  const shown = cards?.filter((c) => c.status === "armed" || c.status === "paused") ?? null;
  return (
    <Tile index={index} label="Your cards" className={className} data-testid="your-cards">
      <TileHead title="Your cards">
        {addHref ? (
          <Link
            href={addHref}
            aria-label="Add a card from a habit"
            className="flex size-12 items-center justify-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-hi"
          >
            <Plus size={20} weight="bold" />
          </Link>
        ) : onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            aria-label="Make your own card"
            aria-expanded={adding}
            className="flex size-12 items-center justify-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-hi"
          >
            <motion.span aria-hidden="true" className="flex" animate={{ rotate: adding ? 45 : 0 }} transition={spring}>
              <Plus size={20} weight="bold" />
            </motion.span>
          </button>
        ) : null}
      </TileHead>
      {shown === null ? (
        error ? (
          <p className="mt-4 text-[15px] text-sub">{error}</p>
        ) : (
          <Loading label="Loading cards" className="mt-4 flex flex-col gap-4">
            <RowSkeleton />
            <RowSkeleton />
          </Loading>
        )
      ) : shown.length === 0 ? (
        <p className="mt-4 text-[15px] leading-[1.4] text-sub">{onAdd && !addHref ? "No cards armed. Arm a habit, or make your own with +." : "No cards armed. Find a habit and arm it to start."}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          <AnimatePresence initial={false}>
            {shown.map((c) => {
              const on = toggle.isOn(c);
              return (
                <motion.li
                  key={c.id}
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: spring }}
                  exit={{ opacity: 0, transition: exitFast }}
                  className="flex items-center gap-3"
                >
                  <TokenMark symbol={c.tokenSymbol} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-[15px] leading-5 text-ink">{c.sentence}</p>
                    <p className="text-[13px] leading-[18px] text-sub">{on ? "On" : "Paused"}</p>
                  </div>
                  <Switch checked={on} onChange={(next) => void toggle.set(c, next)} disabled={toggle.isBusy(c)} label={`${c.sentence} ${on ? "is on" : "is paused"}`} />
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      <p aria-live="polite" className="min-h-[18px] pt-2 text-[13px] leading-[18px] text-refuse">
        {toggle.error ?? ""}
      </p>
    </Tile>
  );
}
