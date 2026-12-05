"use client";

import {
  ArrowsLeftRight,
  Cards,
  Coins,
  Database,
  Lightning,
  Notepad,
  Scales,
  Timer,
  type Icon,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useLive } from "@/components/activity/use-live";
import { Avatar } from "@/components/avatar";
import { ConnectTray } from "@/components/connect-tray";
import { Tile } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { useAgentHistory, useAgentStream, type AgentEvent, type AgentStream, type AgentSummary } from "@/lib/agent-events";
import { cx } from "@/lib/cx";
import { useNow } from "@/lib/hooks";
import { formatUsd } from "@/lib/money";
import { spring } from "@/lib/motion";
import type { CardRow, Status } from "@/lib/types";
import { useUsdRate } from "@/lib/usd";
import { useVaultState } from "@/lib/vault-state";
import { CardsTable } from "./cards-table";
import { DecisionMix } from "./decision-mix";
import { ErrorsPanel } from "./errors-panel";
import { ago, msText, symbolsFrom, type Range } from "./model";
import { PricePanel } from "./price-panel";
import type { SentenceContext } from "./sentence";
import { TickTimeline } from "./tick-timeline";
import { LiveTrace } from "./trace";
import { Dot, PanelError, VERDICT } from "./ui";

export function AgentConsole() {
  const v = useVaultState();
  const advanced = useAdvanced();
  if (!v.checked) return <ConsoleSkeleton />;
  if (!v.signedIn) return <SignedOut />;
  if (!advanced) return <AdvancedOff />;
  return <Body />;
}

/** Desktop: four columns of tiles; tablet two; phone one. */
function Grid({ children, className }: { children: ReactNode; className?: string }) {
  return <div data-wide className={cx("grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4", className)}>{children}</div>;
}

function Body() {
  const [range, setRange] = useState<Range>("1h");
  const stream = useAgentStream();
  const summary = useLive<AgentSummary>(`/agent/summary?range=${range}`, 10_000);
  const cards = useLive<{ cards: CardRow[] }>("/cards", 30_000);
  const status = useLive<Status>("/status", 60_000);
  const decisions = useAgentHistory(["decision"], { limit: 500, refreshMs: 30_000 });
  const prices = useAgentHistory(["price_read", "card_eval"], { limit: 500, refreshMs: 60_000 });
  const tickEnds = useAgentHistory(["tick_end"], { limit: 120, refreshMs: 60_000 });
  const errors = useAgentHistory(["error"], { limit: 50, refreshMs: 30_000 });

  const cardRows = cards.data?.cards ?? null;
  const symbols = useMemo(() => {
    const out: Record<string, string> = { ...symbolsFrom(prices.events ?? []), ...symbolsFrom(stream.events) };
    for (const c of cardRows ?? []) out[c.action.tokenOut] ??= c.tokenSymbol;
    return out;
  }, [prices.events, stream.events, cardRows]);
  const ctx = useMemo<SentenceContext>(() => ({ symbolOf: (id) => symbols[id], topicId: status.data?.topic?.topicId ?? null }), [symbols, status.data]);

  const latestEnd = stream.events.find((e) => e.kind === "tick_end");
  const lastTick = latestTime(latestEnd?.at ?? null, tickEnds.events?.[0]?.at ?? null, summary.data?.ticks.lastAt ?? null);
  const armed = cardRows?.filter((c) => c.status === "armed").length ?? null;
  const both = (hist: AgentEvent[] | null) => (hist ? hist.concat(stream.events) : stream.events);

  return (
    <Grid>
      <HeaderStrip stream={stream} lastTick={lastTick} range={range} setRange={setRange} armed={armed} summaryError={summary.data ? null : summary.error} />
      <Kpis summary={summary.path === `/agent/summary?range=${range}` ? summary.data : null} stale={summary.data} range={range} />
      <TickTimeline index={9} className="md:col-span-2 xl:col-span-3" tickEnds={both(tickEnds.events)} buffer={stream.events} loading={!stream.loaded && tickEnds.events === null} />
      <ErrorsPanel
        index={10}
        className="md:col-span-2 xl:col-span-1"
        counts={summary.data?.errors ?? null}
        events={both(errors.events)}
        ctx={ctx}
        range={range}
        loading={summary.data === null && !summary.error}
      />
      {/* The trace spans two rows on desktop; prices and the decision mix stack beside it. */}
      <LiveTrace index={11} className="md:col-span-2 xl:col-span-3 xl:row-span-2" stream={stream} ctx={ctx} />
      <PricePanel index={12} events={both(prices.events)} cards={cardRows} symbols={symbols} range={range} loading={prices.events === null && !stream.loaded} />
      <DecisionMix index={13} events={both(decisions.events)} range={range} loading={decisions.events === null && !stream.loaded} error={decisions.events === null ? decisions.error : null} />
      <CardsTable index={14} className="md:col-span-2 xl:col-span-4" cards={summary.data?.cards ?? null} rows={cardRows} symbols={symbols} error={summary.data ? null : summary.error} />
    </Grid>
  );
}

const latestTime = (...isos: (string | null)[]) => {
  const ts = isos.filter((x): x is string => x !== null).map(Date.parse);
  return ts.length ? Math.max(...ts) : null;
};

/* ---------- Header strip ---------- */

function HeaderStrip({
  stream,
  lastTick,
  range,
  setRange,
  armed,
  summaryError,
}: {
  stream: AgentStream;
  lastTick: number | null;
  range: Range;
  setRange: (r: Range) => void;
  armed: number | null;
  summaryError: string | null;
}) {
  return (
    <Tile index={0} label="Agent status" className="md:col-span-2 xl:col-span-4 !py-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar agent size={44} label="Alter agent" />
          <div className="min-w-0">
            <h2 className="tile-title text-ink">Alter agent</h2>
            <p className="truncate text-[13px] leading-[18px] text-sub">
              Checks your cards every 5 s{armed !== null ? ` · ${armed === 1 ? "1 card" : `${armed} cards`} on` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:justify-end">
          <LiveBadge state={stream.state} via={stream.via} lastTick={lastTick} />
          <RangeToggle value={range} onChange={setRange} />
        </div>
      </div>
      {summaryError ? <PanelError className="mt-3">The summary could not load: {summaryError}</PanelError> : null}
    </Tile>
  );
}

const STATE_TEXT = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting", offline: "Offline" } as const;
const STATE_COLOR = { connecting: "var(--sub)", live: "var(--cyan)", reconnecting: "var(--pink)", offline: "var(--refuse)" } as const;

/** A pulsing cyan dot (opacity only, no glow) and when the last tick ran. */
function LiveBadge({ state, via, lastTick }: { state: AgentStream["state"]; via: AgentStream["via"]; lastTick: number | null }) {
  const now = useNow(1000);
  const reduce = useReducedMotion();
  const live = state === "live";
  return (
    <p className="flex min-w-0 items-center gap-2 text-[15px] leading-5 whitespace-nowrap text-ink" aria-live="polite">
      <span className="relative inline-flex size-2.5">
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full"
          style={{ background: STATE_COLOR[state] }}
          animate={live && !reduce ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
          transition={live && !reduce ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
        />
      </span>
      <span className="font-medium">{STATE_TEXT[state]}</span>
      {via === "poll" && live ? <span className="hidden text-sub md:inline">(checking every 3 s)</span> : null}
      <span className="text-sub">·</span>
      <span className="text-sub tabular-nums">{lastTick === null ? "No tick yet" : `Last tick ${ago(lastTick, now)}`}</span>
    </p>
  );
}

function RangeToggle({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const options: { id: Range; label: string; spoken: string }[] = [
    { id: "1h", label: "1h", spoken: "Last hour" },
    { id: "24h", label: "24h", spoken: "Last 24 hours" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Time range"
      className="relative inline-flex h-11 flex-none items-center rounded-full bg-bg p-1"
      onKeyDown={(e) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const next = value === "1h" ? "24h" : "1h";
        onChange(next);
        refs.current[next === "1h" ? 0 : 1]?.focus();
      }}
    >
      {options.map((o, i) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.spoken}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.id)}
            className={cx("relative isolate h-9 min-w-[56px] rounded-full px-4 text-[14px] font-medium transition-colors duration-200", on ? "text-on-primary" : "text-ink hover:text-sub")}
          >
            {on ? <motion.span layoutId="agent-range" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-primary" /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- KPIs ---------- */

function Kpis({ summary, stale, range }: { summary: AgentSummary | null; stale: AgentSummary | null; range: Range }) {
  const rate = useUsdRate();
  // During a range switch the old numbers stay, faded, until the new ones land.
  const s = summary ?? stale;
  const switching = summary === null && stale !== null;
  const span = range === "1h" ? "in the last hour" : "in the last 24 hours";
  if (!s) {
    return (
      <Loading label="Loading the agent's numbers" className="contents">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="tile">
            <Skeleton width={110} height={14} radius={5} />
            <Skeleton className="mt-5" width={96} height={36} radius={8} />
            <Skeleton className="mt-3" width={150} height={10} radius={4} />
          </div>
        ))}
      </Loading>
    );
  }
  const d = { allow: s.decisions.allow ?? 0, ask: s.decisions.ask ?? 0, refuse: s.decisions.refuse ?? 0 };
  const decisions = d.allow + d.ask + d.refuse;
  const usd = rate === null ? null : formatUsd(s.feesHbar * rate);
  const kpis: { label: string; icon: Icon; value: string; sub: ReactNode; extra?: ReactNode }[] = [
    {
      label: "Ticks per minute",
      icon: Timer,
      value: s.ticks.count ? s.ticks.perMin.toFixed(1) : "0",
      sub: `p95 ${msText(s.ticks.p95Ms)} · p50 ${msText(s.ticks.p50Ms)}${s.ticks.skipped ? ` · ${s.ticks.skipped} skipped` : ""}`,
    },
    { label: "Cards evaluated", icon: Cards, value: String(s.cardsEvaluated), sub: `${s.ticks.count} ticks ${span}` },
    {
      label: "Triggers",
      icon: Lightning,
      value: String(s.triggers),
      sub: s.cardsEvaluated ? `${((s.triggers / s.cardsEvaluated) * 100).toFixed(1)}% of checks fired` : "No checks yet",
    },
    {
      label: "Decisions",
      icon: Scales,
      value: String(decisions),
      sub: (
        <span className="flex flex-wrap gap-x-3 gap-y-0.5">
          <Dot color={VERDICT.allow.color}>{d.allow} allowed</Dot>
          <Dot color={VERDICT.ask.color}>{d.ask} asked</Dot>
          <Dot color={VERDICT.refuse.color}>{d.refuse} refused</Dot>
        </span>
      ),
      extra: <SplitBar parts={[d.allow, d.ask, d.refuse]} colors={[VERDICT.allow.color, VERDICT.ask.color, VERDICT.refuse.color]} />,
    },
    {
      label: "Swaps",
      icon: ArrowsLeftRight,
      value: String(s.swaps.ok),
      sub: `${s.swaps.ok} ok · ${s.swaps.failed} failed · ${s.swaps.unknown} unknown`,
    },
    { label: "HCS writes", icon: Notepad, value: String(s.hcs.writes), sub: s.hcs.failures ? `${s.hcs.failures} failed, retried later` : "0 failed" },
    { label: "Fees", icon: Coins, value: usd ?? `${s.feesHbar.toFixed(3)}`, sub: `${s.feesHbar.toFixed(3)} HBAR · estimated` },
    {
      label: "Mirror reads",
      icon: Database,
      value: String(s.mirrorReads.count),
      sub: `${s.mirrorReads.failed} failed · p95 ${msText(s.mirrorReads.p95Ms)}`,
    },
  ];
  return (
    <>
      {kpis.map((k, i) => (
        <Tile key={k.label} index={1 + i} label={k.label} className={cx("flex flex-col transition-opacity duration-200", switching && "opacity-60")}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[15px] leading-5 font-medium text-ink">{k.label}</h3>
            <k.icon size={20} className="flex-none text-sub" aria-hidden="true" />
          </div>
          <p className="money mt-4 text-[40px] leading-[46px] text-ink">{k.value}</p>
          {k.extra ? <div className="mt-3">{k.extra}</div> : null}
          <div className="mt-2 font-mono text-[12px] leading-[18px] tracking-[-0.01em] text-sub tabular-nums">{k.sub}</div>
        </Tile>
      ))}
    </>
  );
}

/** A thin bar split by share, segments apart by 2px. */
function SplitBar({ parts, colors }: { parts: number[]; colors: string[] }) {
  const total = parts.reduce((a, b) => a + b, 0);
  if (!total) return <div aria-hidden="true" className="h-2 rounded-full bg-tile-hi" />;
  return (
    <div aria-hidden="true" className="flex h-2 gap-[2px]">
      {parts.map((p, i) => (p > 0 ? <span key={i} className="rounded-full" style={{ flexGrow: p, flexBasis: 0, minWidth: 6, background: colors[i] }} /> : null))}
    </div>
  );
}

/* ---------- Other states ---------- */

function SignedOut() {
  return (
    <Grid>
      <Tile className="md:col-span-2 xl:col-span-4" label="Agent console">
        <div className="flex flex-col items-center px-2 py-10 text-center">
          <Avatar agent size={44} />
          <p className="mt-5 max-w-[460px] font-serif text-[30px] leading-[36px] tracking-[-0.01em] text-balance text-ink">Sign in to see your agent.</p>
          <p className="mt-3 max-w-[420px] text-[15px] leading-[1.4] text-balance text-sub">The console shows every check your agent runs on your cards, live, with links to HashScan.</p>
          <div className="mt-7 w-full max-w-[260px]">
            <ConnectTray place="tile" />
          </div>
        </div>
      </Tile>
    </Grid>
  );
}

function AdvancedOff() {
  return (
    <Grid>
      <Tile className="md:col-span-2 xl:col-span-4" label="Agent console">
        <div className="flex flex-col items-center px-2 py-10 text-center">
          <Avatar agent size={44} />
          <p className="mt-5 max-w-[460px] font-serif text-[30px] leading-[36px] tracking-[-0.01em] text-balance text-ink">The agent console is part of Advanced.</p>
          <p className="mt-3 max-w-[420px] text-[15px] leading-[1.4] text-balance text-sub">Turn on Advanced to see each tick, check and trade your agent runs.</p>
          <button type="button" className="pill pill-primary mt-7" onClick={() => setAdvanced(true)}>
            Turn on Advanced
          </button>
        </div>
      </Tile>
    </Grid>
  );
}

export function ConsoleSkeleton() {
  return (
    <Loading label="Loading the agent console" data-wide className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <div className="tile flex items-center gap-3 md:col-span-2 xl:col-span-4">
        <Skeleton width={44} height={44} radius="50%" />
        <div className="flex flex-col gap-2">
          <Skeleton width={140} height={16} radius={5} />
          <Skeleton width={200} height={10} radius={4} />
        </div>
      </div>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="tile">
          <Skeleton width={110} height={14} radius={5} />
          <Skeleton className="mt-5" width={96} height={36} radius={8} />
        </div>
      ))}
      <div className="tile md:col-span-2 xl:col-span-3">
        <Skeleton width={160} height={22} radius={6} />
        <Skeleton className="mt-6" height={320} radius={14} />
      </div>
      <div className="tile md:col-span-2 xl:col-span-1">
        <Skeleton width={100} height={22} radius={6} />
        <Skeleton className="mt-6" height={320} radius={14} />
      </div>
    </Loading>
  );
}
