"use client";

import { ArrowRight } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { TokenMark, TradeRow } from "@/components/dashboard/rows";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { useAdvanced } from "@/lib/advanced";
import { durationParts } from "@/lib/habits";
import { formatUsd } from "@/lib/money";
import type { FoundHabit } from "@/lib/types";
import { useUsdRate } from "@/lib/usd";
import { hbarText } from "@/lib/vault-calls";
import { Figure } from "./bits";
import { clockTime, habitConfidence, shortDate } from "./model";

export type CardState = "armed" | "pending" | "paused" | null;

const STATE_WORDS: Record<Exclude<CardState, null>, string> = {
  armed: "Armed",
  pending: "Waiting for your signature",
  paused: "Paused",
};

const evidenceWords = (n: number) => `${n} evidence trade${n === 1 ? "" : "s"}`;

/** Token, its name, the evidence count or what you did with the card, and how sure the habit is. */
export function HabitHead({ found, state, edited }: { found: FoundHabit; state: CardState; edited: boolean }) {
  const advanced = useAdvanced();
  const confidence = habitConfidence(found);
  const sub = [advanced ? found.habit.token : null, evidenceWords(found.evidence.length), edited ? "Edited" : null].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-3">
      <TokenMark symbol={found.tokenSymbol} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-[16px] leading-5 font-medium text-ink">
          {found.tokenSymbol}
          {state ? (
            <span className="text-[13px] font-normal text-sub" data-testid="card-state">
              · {STATE_WORDS[state]}
            </span>
          ) : null}
        </p>
        <p className="truncate text-[13px] leading-[18px] text-sub">{sub}</p>
      </div>
      <Chip label={`${confidence} confidence`}>{confidence} confidence</Chip>
    </div>
  );
}

function short(minutes: number) {
  const d = durationParts(minutes);
  return { value: d.value, unit: d.unit.startsWith("minute") ? "min" : d.unit.startsWith("hour") ? "h" : d.unit };
}

/** The habit's numbers, as the sentence states them. */
export function HabitFigures({ found, className }: { found: FoundHabit; className?: string }) {
  const h = found.habit;
  const win = short(h.windowMin);
  const gap = short(h.medianGapMin);
  const period = short(h.periodDays * 1440);
  return (
    <dl className={className ?? "grid grid-cols-3 gap-x-4 gap-y-4"}>
      <Figure label="Dip" value={`${Math.abs(h.medianDipPct)}%`} />
      <Figure label="Window" value={win.value} unit={win.unit} />
      <Figure label="Size" value={h.medianSize} unit="HBAR" />
      <Figure label="About every" value={gap.value} unit={gap.unit} />
      <Figure label={`Buys in ${period.value} ${period.unit}`} value={h.count} />
    </dl>
  );
}

/** The trades the habit rests on, as "Recent trades" rows, each opening HashScan. */
export function EvidenceTile({ found, index = 0, className }: { found: FoundHabit; index?: number; className?: string }) {
  const rate = useUsdRate();
  const advanced = useAdvanced();
  const n = found.evidence.length;
  return (
    <Tile index={index} label="Evidence trades" className={className}>
      <TileHead title="Evidence trades" serif>
        <Chip>{evidenceWords(n)}</Chip>
      </TileHead>
      <p className="mt-2 text-[15px] leading-[1.4] text-sub">The buys the habit rests on. Each opens on HashScan.</p>
      <ul className="mt-6 grid gap-x-10 gap-y-5 md:grid-cols-2" data-testid="evidence">
        {found.evidence.map((t) => (
          <li key={t.txId}>
            <TradeRow
              symbol={found.tokenSymbol}
              title={`Bought ${Number(t.amountOut.toFixed(2))} ${found.tokenSymbol}`}
              sub={advanced ? <span className="font-mono text-[12px]">{t.txId}</span> : `${shortDate(t.ts)} · ${clockTime(t.ts)}`}
              usd={rate === null ? `${hbarText(t.amountIn)} HBAR` : `-${formatUsd(t.amountIn * rate)}`}
              hbar={rate === null ? undefined : `${hbarText(t.amountIn)} HBAR`}
              href={t.url}
              arrow
            />
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/** A found habit as a tile: token, the plain sentence, its evidence count and confidence; Replay opens it. */
export function HabitCard({
  found,
  state,
  edited,
  onOpen,
  onReject,
  index = 0,
}: {
  found: FoundHabit;
  state: CardState;
  edited: boolean;
  onOpen: () => void;
  /** Null hides Reject: an armed pattern card is stopped from its own place, not by hiding it here. */
  onReject: (() => void) | null;
  index?: number;
  actions?: ReactNode;
}) {
  return (
    <Tile index={index} label={`${found.tokenSymbol} habit`} className="flex h-full flex-col" data-testid="habit-card">
      <div data-token={found.habit.token} className="flex flex-1 flex-col">
        <HabitHead found={found} state={state} edited={edited} />
        <button type="button" onClick={onOpen} className="mt-5 block flex-1 rounded-[12px] text-left" aria-label={`Open the replay of the ${found.tokenSymbol} habit`}>
          <p className="text-[20px] leading-[1.35] tracking-[-0.015em] text-pretty text-ink">{found.sentence}</p>
        </button>
        <div className="mt-6 flex items-center gap-2">
          <button type="button" className="pill pill-primary flex-1" onClick={onOpen}>
            Replay
            <ArrowRight size={18} weight="bold" aria-hidden="true" />
          </button>
          {onReject ? (
            <button type="button" className="pill pill-secondary" onClick={onReject}>
              Reject
            </button>
          ) : null}
        </div>
      </div>
    </Tile>
  );
}
