"use client";

import { Plus, Trash } from "@phosphor-icons/react";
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

/**
 * Delete a card (POST /cards/:id/delete), after the owner confirms in the row. The card is kept as rejected
 * on the server, so its trades and log stay; it leaves every list and the agent stops running it.
 */
export function useCardDelete(onChanged: () => void) {
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(card: CardRow) {
    setBusy(card.id);
    setError(null);
    try {
      await api(`/cards/${card.id}/delete`, "POST");
      setAsking(null);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return { asking, ask: setAsking, remove, busy, error };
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
  const del = useCardDelete(refresh);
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
                  {del.asking === c.id ? (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] leading-5 text-ink">Delete this card?</p>
                        <p className="text-[13px] leading-[18px] text-sub">It stops trading. Past trades stay in your log.</p>
                      </div>
                      <button type="button" className="pill pill-secondary h-10 px-4 text-[14px]" onClick={() => del.ask(null)} disabled={del.busy === c.id}>
                        Keep
                      </button>
                      <button
                        type="button"
                        className="pill pill-primary h-10 px-4 text-[14px]"
                        onClick={() => void del.remove(c)}
                        disabled={del.busy === c.id}
                        aria-label={`Delete ${c.sentence}`}
                      >
                        {del.busy === c.id ? "Deleting" : "Delete"}
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[15px] leading-5 text-ink">{c.sentence}</p>
                        <p className="text-[13px] leading-[18px] text-sub">{on ? "On" : "Paused"}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => del.ask(c.id)}
                        disabled={toggle.isBusy(c)}
                        aria-label={`Delete card: ${c.sentence}`}
                        className="flex size-10 flex-none items-center justify-center rounded-full text-sub transition-colors hover:bg-bg hover:text-refuse"
                      >
                        <Trash size={18} />
                      </button>
                      <Switch checked={on} onChange={(next) => void toggle.set(c, next)} disabled={toggle.isBusy(c)} label={`${c.sentence} ${on ? "is on" : "is paused"}`} />
                    </>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      <p aria-live="polite" className="min-h-[18px] pt-2 text-[13px] leading-[18px] text-refuse">
        {toggle.error ?? del.error ?? ""}
      </p>
    </Tile>
  );
}
