"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useAdvanced } from "@/lib/advanced";
import { durationParts } from "@/lib/habits";
import type { FoundHabit } from "@/lib/types";
import { Disclosure, Figure, TokenLogo } from "./bits";
import { clockTime, shortDate } from "./model";

export type CardState = "armed" | "pending" | "paused" | null;

const STATE_WORDS: Record<Exclude<CardState, null>, string> = {
  armed: "Armed",
  pending: "Waiting for your signature",
  paused: "Paused",
};

/** Shared by the list card and the opened card, so the surface and header travel between them. */
export const surfaceId = (hash: string) => `habit-surface-${hash}`;
export const headId = (hash: string) => `habit-head-${hash}`;

export function HabitHead({ found, state, edited }: { found: FoundHabit; state: CardState; edited: boolean }) {
  const advanced = useAdvanced();
  return (
    <motion.div layoutId={headId(found.evidenceHash)} layout="position" className="flex items-center gap-3">
      <TokenLogo symbol={found.tokenSymbol} />
      <span className="text-[17px] leading-6 font-medium tracking-[-0.015em] text-ink">{found.tokenSymbol}</span>
      {advanced ? <span className="font-mono text-[12px] text-grey">{found.habit.token}</span> : null}
      <span className="ml-auto flex items-center gap-3 text-[13px] text-sub">
        {edited ? <span>Edited</span> : null}
        {state ? (
          <span className="flex items-center gap-1.5 text-ink" data-testid="card-state">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-ink" />
            {STATE_WORDS[state]}
          </span>
        ) : null}
      </span>
    </motion.div>
  );
}

function short(minutes: number) {
  const d = durationParts(minutes);
  return { value: d.value, unit: d.unit.startsWith("minute") ? "min" : d.unit.startsWith("hour") ? "h" : d.unit };
}

/** The habit's numbers, as the sentence states them. */
export function HabitFigures({ found }: { found: FoundHabit }) {
  const h = found.habit;
  const win = short(h.windowMin);
  const gap = short(h.medianGapMin);
  const period = short(h.periodDays * 1440);
  return (
    <dl className="grid grid-cols-3 gap-x-4 gap-y-4 sm:grid-cols-5">
      <Figure label="Dip" value={`${Math.abs(h.medianDipPct)}%`} />
      <Figure label="Window" value={win.value} unit={win.unit} />
      <Figure label="Size" value={h.medianSize} unit="HBAR" />
      <Figure label="About every" value={gap.value} unit={gap.unit} />
      <Figure label={`Buys in ${period.value} ${period.unit}`} value={h.count} />
    </dl>
  );
}

/** The trades the habit rests on, each linked to HashScan. Advanced only. */
export function Evidence({ found }: { found: FoundHabit }) {
  const advanced = useAdvanced();
  const n = found.evidence.length;
  if (!advanced) return null;
  return (
    <Disclosure label={`${n} evidence trade${n === 1 ? "" : "s"}`}>
      <ul className="flex flex-col" data-testid="evidence">
        {found.evidence.map((t) => (
          <li key={t.txId} className="flex min-h-[40px] items-center gap-3 border-b border-hair py-1.5 text-[14px] last:border-b-0">
            <span className="w-[92px] flex-none text-sub tabular-nums">
              {shortDate(t.ts)} {clockTime(t.ts)}
            </span>
            <span className="flex-none text-ink tabular-nums">
              {t.amountIn} HBAR <span className="text-grey">→</span> {Number(t.amountOut.toFixed(2))} {found.tokenSymbol}
            </span>
            <a href={t.url} target="_blank" rel="noreferrer" className="ml-auto min-w-0 truncate font-mono text-[12px] text-sub underline-offset-2 hover:text-ink hover:underline">
              {t.txId}
            </a>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

export function HabitCard({
  found,
  state,
  edited,
  onOpen,
  onReject,
  actions,
}: {
  found: FoundHabit;
  state: CardState;
  edited: boolean;
  onOpen: () => void;
  /** Null hides Reject: an armed pattern card is stopped from its own place, not by hiding it here. */
  onReject: (() => void) | null;
  actions?: ReactNode;
}) {
  return (
    <div className="relative isolate px-5 pt-5 pb-4 md:px-6 md:pt-6" data-testid="habit-card" data-token={found.habit.token}>
      <motion.div layoutId={surfaceId(found.evidenceHash)} className="absolute inset-0 -z-10 bg-tray shadow-lift" style={{ borderRadius: 24 }} />
      <HabitHead found={found} state={state} edited={edited} />
      <button type="button" onClick={onOpen} className="mt-3 block w-full rounded-[10px] text-left" aria-label={`Open the replay of the ${found.tokenSymbol} habit`}>
        <p className="text-[17px] leading-[1.4] tracking-[-0.01em] text-pretty text-ink">{found.sentence}</p>
        <div className="mt-5">
          <HabitFigures found={found} />
        </div>
      </button>
      <div className="relative mt-5 min-h-[33px] border-t border-hair pt-3">
        <Evidence found={found} />
        <div className="absolute top-3 right-0 flex items-center gap-4">
          {actions}
          {onReject ? (
            <button type="button" className="rounded px-1 text-[14px] text-sub hover:text-ink" onClick={onReject}>
              Reject
            </button>
          ) : null}
          <button type="button" className="more rounded text-[14px]" onClick={onOpen}>
            Replay <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    </div>
  );
}
