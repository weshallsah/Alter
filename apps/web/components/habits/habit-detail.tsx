"use client";

import { ArrowLeft } from "@phosphor-icons/react";
import { useMemo, useState, type ReactNode } from "react";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { useAdvanced } from "@/lib/advanced";
import { periodWords, replayTimeline } from "@/lib/habits";
import type { CardDraft, FoundHabit, ReplayReport } from "@/lib/types";
import { ReplayCounts } from "./counts";
import { EvidenceTile, HabitFigures, HabitHead, type CardState } from "./habit-card";
import { cardSentence, clockTime, replayPeriod, shortDate } from "./model";
import { ReplayChart, type Counts } from "./replay-chart";
import type { PriceState } from "./use-habits";

/** An opened habit: the replay tile on the real price line, the count tiles, the evidence, and the card with Arm. */
export function HabitDetail({
  found,
  draft,
  replay,
  prices,
  state,
  edited,
  onBack,
  actions,
  slot,
}: {
  found: FoundHabit;
  /** The card's numbers now: the draft, or the owner's edit. */
  draft: CardDraft;
  /** The replay for `draft`: the api's for the unedited draft, else re-run here on the same prices. */
  replay: ReplayReport | null;
  prices: PriceState | undefined;
  state: CardState;
  edited: boolean;
  onBack: () => void;
  actions: ReactNode;
  slot?: ReactNode;
}) {
  const period = useMemo(() => replayPeriod(found), [found]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const shown = counts ?? (replay ? { matched: replay.coincided, extra: replay.extra, missed: replay.missed } : null);
  const advanced = useAdvanced();
  const canDraw = Boolean(prices && !prices.error && prices.points.length > 1 && replay && period);

  return (
    <div className="flex flex-col gap-4" data-testid="habit-detail">
      <div>
        <button type="button" onClick={onBack} className="more -ml-1 flex h-10 items-center gap-2 rounded-full px-1 text-[15px]">
          <ArrowLeft size={16} weight="bold" aria-hidden="true" /> All habits
        </button>
      </div>

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
        <div className="contents lg:col-span-2 lg:flex lg:flex-col lg:gap-4">
          <Tile index={0} label="Replay" className="order-2 lg:order-none">
            <TileHead title="Replay" serif>
              {period ? <Chip>{periodWords(period.from, period.to)}</Chip> : null}
            </TileHead>
            <p className="mt-2 max-w-[560px] text-[15px] leading-[1.4] text-sub">
              Your real buys on the real {found.tokenSymbol} price, and when this card would have bought, drawn in order.
            </p>
            <div className="mt-6">
              {canDraw && period && replay && prices ? (
                <ReplayChart
                  prices={prices.points}
                  period={period}
                  buys={found.buys}
                  replay={replay}
                  tokenSymbol={found.tokenSymbol}
                  onCounts={(n) => setCounts((c) => (c && c.matched === n.matched && c.extra === n.extra && c.missed === n.missed ? c : n))}
                />
              ) : (
                <p className="flex min-h-[120px] items-center text-[15px] text-sub">
                  {prices?.error ?? (found.replay === null ? "No price history for this token, so there is nothing to replay." : "No buys to replay.")}
                </p>
              )}
            </div>
            {replay && (edited || advanced) ? (
              <p className="mt-4 text-[13px] leading-[1.4] text-sub" data-testid="replay-source">
                {edited
                  ? "Replayed with your numbers on the same prices."
                  : prices?.agrees === false
                    ? "The line may sit a little off the marks; the counts are exact."
                    : `Matched means you bought within ${replay.toleranceMin} min of when Alter would have.`}
              </p>
            ) : null}
          </Tile>

          {shown && replay ? (
            <ReplayCounts index={1} className="order-3 lg:order-none" matched={shown.matched} extra={shown.extra} missed={shown.missed} realTrades={replay.realTrades} />
          ) : null}

          <EvidenceTile index={4} found={found} className="order-5 lg:order-none" />
        </div>

        <div className="contents lg:flex lg:flex-col lg:gap-4">
          <Tile index={1} label={`${found.tokenSymbol} habit`} className="order-1 lg:order-none">
            <HabitHead found={found} state={state} edited={edited} />
            <p className="mt-5 text-[20px] leading-[1.35] tracking-[-0.015em] text-pretty text-ink">{found.sentence}</p>
            <HabitFigures found={found} className="mt-6 grid grid-cols-3 gap-x-4 gap-y-5" />
            <div className="mt-6">
              <p className="text-[13px] leading-[18px] text-sub">The card</p>
              <p className="mt-1 text-[16px] leading-[1.4] tracking-[-0.01em] text-ink" data-testid="card-sentence">
                {cardSentence(draft, found.tokenSymbol)}
              </p>
            </div>
            <div className="mt-6 flex flex-col gap-2">{actions}</div>
          </Tile>

          {slot}

          {replay && advanced ? (
            <Tile index={5} label="Each buy" className="order-6 lg:order-none">
              <TileHead title="Each buy, yours and Alter's" />
              <Timeline found={found} replay={replay} />
            </Tile>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const KIND_WORDS = { both: "Matched", "card only": "Extra", "you only": "Missed" } as const;

function Timeline({ found, replay }: { found: FoundHabit; replay: ReplayReport }) {
  const rows = replayTimeline(replay.fires, found.buys);
  return (
    <ul className="mt-4 flex flex-col gap-3" data-testid="timeline">
      {rows.map((r, i) => (
        <li key={`${r.at}-${i}`} className="flex items-center gap-3 text-[14px]">
          <span className="w-[96px] flex-none text-sub tabular-nums">
            {shortDate(r.at)} {clockTime(r.at)}
          </span>
          <span className="w-[64px] flex-none text-ink">{KIND_WORDS[r.kind]}</span>
          <span className="min-w-0 flex-1 truncate text-sub">{r.buy ? `You, ${r.buy.amountIn} HBAR` : "Alter would have"}</span>
          {r.buy ? (
            <a href={r.buy.url} target="_blank" rel="noreferrer" className="flex-none font-mono text-[12px] text-sub underline-offset-2 hover:text-ink hover:underline">
              HashScan
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
