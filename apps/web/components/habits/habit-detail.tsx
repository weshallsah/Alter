"use client";

import { ArrowLeft, ArrowUpRight, ChartPieSlice, Coins, Timer, TrendDown, TrendUp } from "@phosphor-icons/react";
import { useMemo, useState, type ReactNode } from "react";
import { AccountChip } from "@/components/account-chip";
import { TokenMark } from "@/components/dashboard/rows";
import { Chip, Tile, TileHead } from "@/components/dashboard/tile";
import { Illustration } from "@/components/illustration";
import { RollingNumber } from "@/components/rolling-number";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { durationParts, durationWords } from "@/lib/habits";
import { tradeHbar } from "@/lib/card-size";
import { isSell, type CardDraft, type FoundHabit, type ReplayReport } from "@/lib/types";
import { type CardState } from "./habit-card";
import { cardSentence, clockTime, missReason, rangeWords, replayPeriod, shortDate } from "./model";
import { Glyph, ReplayChart } from "./replay-chart";
import type { PriceState } from "./use-habits";

const THIN = " ";
const EVIDENCE_SHOWN = 5;

const STATE_WORDS: Record<Exclude<CardState, null>, string> = {
  armed: "Armed",
  pending: "Waiting for your signature",
  paused: "Paused",
};

/** An opened habit: what you did, the replay on your own trades, how it came out, the card to arm, and every buy. */
export function HabitDetail({
  found,
  account,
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
  /** The account whose history this is. */
  account: string;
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
  const advanced = useAdvanced();
  const canDraw = Boolean(prices && !prices.error && prices.points.length > 1 && replay && period);
  const h = found.habit;
  const sellHabit = h.side === "sell";
  const sym = found.tokenSymbol;

  return (
    <div className="flex flex-col gap-4" data-testid="habit-detail">
      <div>
        <button type="button" onClick={onBack} className="more -ml-1 flex h-10 items-center gap-2 rounded-full px-1 text-[15px]">
          <ArrowLeft size={16} weight="bold" aria-hidden="true" /> All habits
        </button>
      </div>

      <Tile index={0} label={`${sym} habit`} className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <TokenMark symbol={sym} />
            <h2 className="serif-title text-ink">{sym} {sellHabit ? "rise seller" : "dip buyer"}</h2>
          </div>
          <p className="mt-4 max-w-[640px] text-[20px] leading-[1.4] tracking-[-0.015em] text-pretty text-ink" data-testid="habit-sentence">
            You {sellHabit ? "sold" : "bought"} {sym} {h.count} times in {durationWords(h.periodDays * 1440)}, each after a {sellHabit ? "rise" : "drop"} of about {Math.abs(h.medianDipPct)}% within {durationWords(h.windowMin)}.
          </p>
          {advanced ? <p className="mt-2 text-[13px] leading-[18px] text-sub">{found.sentence}</p> : null}
        </div>
        <div className="flex flex-none flex-wrap items-center gap-3 md:flex-col md:items-end">
          <AccountChip id={account} size="md" />
          <Chip>
            {h.count} of {found.buys.length} {sellHabit ? "sales" : "buys"} fit
          </Chip>
        </div>
      </Tile>

      <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat index={1} label={sellHabit ? "Rise" : "Dip"} value={Math.abs(h.medianDipPct)} unit="%" />
        <Stat index={2} label="Window" {...minutes(h.windowMin)} />
        {sellHabit && h.medianSellPct !== undefined ? (
          <Stat index={3} label="Sold" value={h.medianSellPct} unit="% held" />
        ) : (
          <Stat index={3} label="Size" value={h.medianSize} unit="HBAR" />
        )}
        <Stat index={4} label="About every" {...minutes(h.medianGapMin)} />
        <Stat index={5} label={sellHabit ? "Sales" : "Buys"} value={h.count} className="col-span-2 md:col-span-1" />
      </dl>

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-stretch">
        <Tile index={6} label="Replay" className="lg:col-span-2">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
            <h2 className="serif-title text-ink">Replay on your own trades</h2>
            {period ? <Chip>{rangeWords(period.from, period.to)}</Chip> : null}
          </div>
          <div className="mt-8">
            {canDraw && period && replay && prices ? (
              <ReplayChart prices={prices.points} period={period} buys={found.buys} replay={replay} tokenSymbol={sym} sell={sellHabit} />
            ) : (
              <p className="flex min-h-[160px] items-center text-[15px] text-sub">
                {prices?.error ?? (found.replay === null ? "No price history for this token, so there is nothing to replay." : `No ${sellHabit ? "sales" : "buys"} to replay.`)}
              </p>
            )}
          </div>
          {replay && edited ? (
            <p className="mt-4 text-[13px] leading-[1.4] text-sub" data-testid="replay-source">
              Replayed with your numbers on the same prices.
            </p>
          ) : replay && advanced && prices?.agrees === false ? (
            <p className="mt-4 text-[13px] leading-[1.4] text-sub" data-testid="replay-source">
              The line may sit a little off the marks; the counts are exact.
            </p>
          ) : null}
        </Tile>

        <OutcomeTile index={7} found={found} draft={draft} replay={replay} />
      </div>

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
        <CardTile index={8} draft={draft} tokenSymbol={sym} state={state} edited={edited} actions={actions} className="lg:order-2" />
        <EvidenceTile index={9} found={found} replay={replay} className="lg:order-1 lg:col-span-2" />
      </div>

      {slot}
    </div>
  );
}

function minutes(m: number): { value: number; unit: string } {
  const d = durationParts(m);
  return { value: d.value, unit: d.unit.startsWith("minute") ? "min" : d.unit.startsWith("hour") ? "h" : d.unit };
}

/** A figure tile: the number large in serif, its unit small and grey after a thin space, the label under it. */
function Stat({ label, value, unit, index, className }: { label: string; value: number; unit?: string; index: number; className?: string }) {
  return (
    <Tile index={index} className={cx("flex flex-col justify-between gap-2 !p-6", className)}>
      <dd className="money text-ink" style={{ fontSize: 44, lineHeight: "48px" }}>
        <RollingNumber value={value} />
        {unit ? <span className="ml-1 font-sans text-[17px] tracking-normal text-sub">{`${THIN}${unit}`}</span> : null}
      </dd>
      <dt className="text-[13px] leading-[18px] text-sub">{label}</dt>
    </Tile>
  );
}

const within = (m: number) => (m === 1 ? "a minute" : durationWords(m));

/** Matched, only Alter and missed, each once, with a bar of the three and one honest line on why. */
function OutcomeTile({ found, draft, replay, index }: { found: FoundHabit; draft: CardDraft; replay: ReplayReport | null; index: number }) {
  if (!replay) {
    return (
      <Tile index={index} label="How it came out">
        <TileHead title="How it came out" />
        <p className="mt-4 text-[15px] leading-[1.4] text-sub">No replay to count yet.</p>
      </Tile>
    );
  }
  const total = replay.coincided + replay.extra + replay.missed;
  const [did, trades] = isSell(draft.action) ? ["sold", "sales"] : ["bought", "buys"];
  const rows = [
    { kind: "matched" as const, n: replay.coincided, label: "Matched", why: `you ${did} within ${within(replay.toleranceMin)} of when Alter would have`, bar: "bg-lime" },
    { kind: "extra" as const, n: replay.extra, label: "Only Alter", why: `times only Alter would have ${did}`, bar: "bg-pink" },
    { kind: "missed" as const, n: replay.missed, label: "Missed", why: `your ${trades} Alter would skip`, bar: "bg-[var(--grey)]" },
  ];
  return (
    <Tile index={index} label="How it came out" className="flex flex-col">
      <TileHead title="How it came out" />
      <ul className="mt-6 flex flex-col gap-5" data-testid="replay-counts">
        {rows.map((r) => (
          <li key={r.kind} className="flex items-start gap-4">
            <span className="money w-[64px] flex-none text-ink" style={{ fontSize: 44, lineHeight: "44px" }}>
              <RollingNumber value={r.n} />
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="flex items-center gap-2 text-[15px] leading-5 font-medium text-ink">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <Glyph kind={r.kind} x={8} y={8} />
                </svg>
                {r.label}
              </p>
              <p className="mt-0.5 text-[13px] leading-[18px] text-sub">{r.why}</p>
            </div>
          </li>
        ))}
      </ul>
      <div
        className="mt-6 flex h-2.5 overflow-hidden rounded-full bg-bg"
        role="img"
        aria-label={`${replay.coincided} matched, ${replay.extra} only Alter, ${replay.missed} missed, of ${total}`}
      >
        {total > 0 ? rows.map((r) => (r.n > 0 ? <span key={r.kind} className={cx("h-full", r.bar)} style={{ width: `${(r.n / total) * 100}%` }} /> : null)) : null}
      </div>
      <p className="mt-5 text-[15px] leading-[1.45] text-ink" data-testid="replay-why">
        {whyLine(found, draft, replay)}
      </p>
    </Tile>
  );
}

function whyLine(found: FoundHabit, draft: CardDraft, r: ReplayReport): string {
  const sell = isSell(draft.action);
  const [did, trades, does, moves, moveWords] = sell
    ? ["sold", "sales", "sells", "rises", "rises"]
    : ["bought", "buys", "buys", "falls", "drops"];
  const fit = `That's why it matches ${r.coincided} of ${r.realTrades}.`;
  const wait = draft.conditions.minMinutesSinceLastTrade;
  const reason = missReason(r, found.buys, wait);
  if (!reason)
    return r.extra > 0
      ? `Alter would have ${did} every time you did, and ${r.extra} more ${r.extra === 1 ? "time" : "times"}.`
      : `Alter would have ${did} every time you did, and never when you didn't.`;
  if (reason.cause === "wait") return `Alter waits at least ${durationWords(wait)} between ${trades}, so it skips your quick repeats. ${fit}`;
  const c = draft.conditions;
  return `Alter only ${does} after ${found.tokenSymbol} ${moves} ${Math.abs(c.priceChangePct)}% within ${durationWords(c.windowMin)}, and some of your ${trades} came after smaller ${moveWords}. ${fit}`;
}

/** The rule as four labelled lines, on a pastel cyan feature tile, with Arm and Change numbers. */
function CardTile({
  draft,
  tokenSymbol: sym,
  state,
  edited,
  actions,
  index,
  className,
}: {
  draft: CardDraft;
  tokenSymbol: string;
  state: CardState;
  edited: boolean;
  actions: ReactNode;
  index: number;
  className?: string;
}) {
  const c = draft.conditions;
  const wait = c.minMinutesSinceLastTrade;
  const a = draft.action;
  const sell = isSell(a);
  const lines = [
    {
      icon: sell ? <TrendUp /> : <TrendDown />,
      label: "When",
      text: `${sym} ${sell ? "rises" : "falls"} ${Math.abs(c.priceChangePct)}% or more within ${durationWords(c.windowMin)}`,
    },
    sell
      ? { icon: <Coins />, label: "Sell", text: `${a.sellPct}% of your ${sym} for HBAR` }
      : { icon: <Coins />, label: "Buy", text: `${a.sizeAmount}${THIN}HBAR of ${sym}` },
    { icon: <Timer />, label: "At most", text: wait <= 0 ? `No wait between ${sell ? "sales" : "buys"}` : wait === 1 ? "Once a minute" : `Once every ${durationWords(wait)}` },
    {
      icon: <ChartPieSlice />,
      label: "Only while",
      text: sell
        ? c.maxExposurePct <= 0
          ? `Your vault holds any ${sym}`
          : `${sym} is over ${c.maxExposurePct}% of your vault`
        : c.maxExposurePct >= 100
          ? `Any share of your vault is ${sym}`
          : `${sym} is under ${c.maxExposurePct}% of your vault`,
    },
  ];
  return (
    <Tile index={index} label="The card" className={cx("relative overflow-hidden !bg-cyan-tile text-on-pastel", className)}>
      <Illustration name="card-armed" size={96} className="absolute top-4 right-4" />
      <h2 className="serif-title pr-24">The card</h2>
      <p className="mt-1 min-h-[18px] pr-24 text-[13px] leading-[18px] text-on-pastel/60" data-testid="card-state">
        {[state ? STATE_WORDS[state] : null, edited ? "Your numbers" : null].filter(Boolean).join(" · ")}
      </p>
      <p className="sr-only" data-testid="card-sentence">
        {cardSentence(draft, sym)}
      </p>
      <dl className="mt-6 flex flex-col gap-4">
        {lines.map((l) => (
          <div key={l.label} className="flex items-start gap-3">
            <span aria-hidden="true" className="mt-0.5 flex size-9 flex-none items-center justify-center rounded-full bg-white/70 text-on-pastel [&>svg]:size-[18px]">
              {l.icon}
            </span>
            <div className="min-w-0">
              <dt className="text-[13px] leading-[18px] text-on-pastel/60">{l.label}</dt>
              <dd className="text-[16px] leading-[1.35] tracking-[-0.01em] text-on-pastel">{l.text}</dd>
            </div>
          </div>
        ))}
      </dl>
      <div className="mt-7 flex flex-col gap-2">{actions}</div>
    </Tile>
  );
}

/** Every buy (or, for a sell habit, every sale) of the token in the period, newest first, each marked Matched or Missed and opening HashScan. */
function EvidenceTile({ found, replay, index, className }: { found: FoundHabit; replay: ReplayReport | null; index: number; className?: string }) {
  const advanced = useAdvanced();
  const [all, setAll] = useState(false);
  const matched = new Set(replay?.fires.map((f) => f.matchedTxId).filter(Boolean));
  const buys = [...found.buys].sort((a, b) => (a.ts < b.ts ? 1 : -1));
  const shown = all ? buys : buys.slice(0, EVIDENCE_SHOWN);
  const sell = found.habit.side === "sell";
  const [one, many] = sell ? ["sale", "sales"] : ["buy", "buys"];
  return (
    <Tile index={index} label={`Your ${many}`} className={className}>
      <TileHead title={`Your ${many}`} serif>
        <Chip>{buys.length === 1 ? `1 ${one}` : `${buys.length} ${many}`}</Chip>
      </TileHead>
      <ul className="mt-6 flex flex-col gap-5" data-testid="evidence">
        {shown.map((b) => (
          <li key={b.txId}>
            <a href={b.url} target="_blank" rel="noreferrer" className="-m-1.5 flex items-center gap-3 rounded-[16px] p-1.5 transition-colors hover:bg-tile-hi">
              <TokenMark symbol={found.tokenSymbol} tokenId={found.draft?.action?.tokenOut} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] leading-5 font-medium text-ink">
                  {sell ? "Sold" : "Bought"} {found.tokenSymbol}
                  <span className="hidden sm:inline">
                    {" · "}
                    {tradeHbar(b)}
                    {THIN}HBAR
                  </span>
                </p>
                <p className="truncate text-[13px] leading-[18px] text-sub tabular-nums">
                  {advanced ? (
                    <span className="font-mono text-[12px]">{b.txId}</span>
                  ) : (
                    <>
                      <span className="sm:hidden">
                        {tradeHbar(b)}
                        {THIN}HBAR ·{" "}
                      </span>
                      {shortDate(b.ts)} · {clockTime(b.ts)}
                    </>
                  )}
                </p>
              </div>
              {replay ? (
                <span className={cx("chip-outline flex-none !h-7 text-[13px]", matched.has(b.txId) ? "text-ink" : "text-sub")}>{matched.has(b.txId) ? "Matched" : "Missed"}</span>
              ) : null}
              <ArrowUpRight size={16} weight="bold" aria-label="On HashScan" className="flex-none text-sub" />
            </a>
          </li>
        ))}
      </ul>
      {buys.length > EVIDENCE_SHOWN ? (
        <button type="button" className="more mt-6 rounded text-[15px]" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${buys.length}`}
        </button>
      ) : null}
    </Tile>
  );
}
