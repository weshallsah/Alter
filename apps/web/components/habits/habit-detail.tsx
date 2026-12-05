"use client";

import { motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import { useAdvanced } from "@/lib/advanced";
import { replayTimeline } from "@/lib/habits";
import type { CardDraft, FoundHabit, ReplayReport } from "@/lib/types";
import { Disclosure } from "./bits";
import { ReplayCounts } from "./counts";
import { Evidence, HabitFigures, HabitHead, surfaceId, type CardState } from "./habit-card";
import { cardSentence, clockTime, replayPeriod, shortDate } from "./model";
import { ReplayChart, type Counts } from "./replay-chart";
import type { PriceState } from "./use-habits";

/** An opened habit: the replay drawn on the real price line, its counts, and what you can do with the card. */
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
    <div>
      <button type="button" onClick={onBack} className="more mb-5 rounded text-[15px]">
        <span aria-hidden="true">‹</span> All habits
      </button>

      <div className="relative isolate px-5 pt-5 pb-6 md:px-7 md:pt-7" data-testid="habit-detail">
        <motion.div layoutId={surfaceId(found.evidenceHash)} className="absolute inset-0 -z-10 bg-tray shadow-lift" style={{ borderRadius: 24 }} />
        <HabitHead found={found} state={state} edited={edited} />

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.12, duration: 0.25 } }}>
          <p className="mt-3 text-[17px] leading-[1.4] tracking-[-0.01em] text-pretty text-ink">{found.sentence}</p>
          <div className="mt-5">
            <HabitFigures found={found} />
          </div>

          <div className="mt-7 border-t border-hair pt-5">
            <p className="text-[13px] text-sub">The card</p>
            <p className="mt-1 text-[16px] leading-[1.4] tracking-[-0.01em] text-ink" data-testid="card-sentence">
              {cardSentence(draft, found.tokenSymbol)}
            </p>
          </div>

          <div className="mt-6">
            {canDraw && period && replay && prices ? (
              <ReplayChart prices={prices.points} period={period} buys={found.buys} replay={replay} tokenSymbol={found.tokenSymbol} onCounts={(n) => setCounts((c) => (c && c.matched === n.matched && c.extra === n.extra && c.missed === n.missed ? c : n))} />
            ) : (
              <p className="flex min-h-[60px] items-center text-[14px] text-sub">
                {prices?.error ?? (found.replay === null ? "No price history for this token, so there is nothing to replay." : "No buys to replay.")}
              </p>
            )}
          </div>

          {shown && replay ? (
            <div className="mt-6">
              <ReplayCounts matched={shown.matched} extra={shown.extra} missed={shown.missed} realTrades={replay.realTrades} />
              {edited || advanced ? (
                <p className="mt-3 text-[13px] leading-[1.4] text-sub" data-testid="replay-source">
                  {edited
                    ? "Replayed with your numbers on the same prices."
                    : prices?.agrees === false
                      ? "The line may sit a little off the marks; the counts above are exact."
                      : `Matched means you bought within ${replay.toleranceMin} min of when Alter would have.`}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-6 flex flex-wrap items-center gap-3">{actions}</div>

          {slot}

          {replay && advanced ? (
            <Disclosure label="Each buy, yours and Alter's" className="mt-6">
              <Timeline found={found} replay={replay} />
            </Disclosure>
          ) : null}
          <div className="mt-3">
            <Evidence found={found} />
          </div>
        </motion.div>
      </div>
    </div>
  );
}

const KIND_WORDS = { both: "Matched", "card only": "Extra", "you only": "Missed" } as const;

function Timeline({ found, replay }: { found: FoundHabit; replay: ReplayReport }) {
  const rows = replayTimeline(replay.fires, found.buys);
  return (
    <ul className="flex flex-col" data-testid="timeline">
      {rows.map((r, i) => (
        <li key={`${r.at}-${i}`} className="flex min-h-[40px] items-center gap-3 border-b border-hair py-1.5 text-[14px] last:border-b-0">
          <span className="w-[92px] flex-none text-sub tabular-nums">
            {shortDate(r.at)} {clockTime(r.at)}
          </span>
          <span className="w-[84px] flex-none text-ink">{KIND_WORDS[r.kind]}</span>
          <span className="min-w-0 flex-1 truncate text-sub">
            {r.buy ? `You bought with ${r.buy.amountIn} HBAR` : "Alter would have bought"}
          </span>
          {r.buy ? (
            <a href={r.buy.url} target="_blank" rel="noreferrer" className="flex-none font-mono text-[12px] text-sub underline-offset-2 hover:text-ink hover:underline">
              HashScan ›
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
