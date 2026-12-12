"use client";

import { ArrowRight } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { TokenMark } from "@/components/dashboard/rows";
import { Chip, Tile } from "@/components/dashboard/tile";
import { useAdvanced } from "@/lib/advanced";
import { TestStockTag } from "@/components/disclaimers";
import type { FoundHabit } from "@/lib/types";
import { habitConfidence } from "./model";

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
  const sub = [advanced ? found.habit.token : null, found.habit.side === "sell" ? "Sells" : "Buys", evidenceWords(found.evidence.length), edited ? "Edited" : null].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-3">
      <TokenMark symbol={found.tokenSymbol} tokenId={found.draft?.action?.tokenOut} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-[16px] leading-5 font-medium text-ink">
          {found.tokenSymbol}
          <TestStockTag symbol={found.tokenSymbol} className="text-[13px]" />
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
