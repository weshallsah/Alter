"use client";

import { CaretDown, Pause, Play, WarningCircle } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { maxId, type AgentEvent, type AgentStream } from "@/lib/agent-events";
import { cx } from "@/lib/cx";
import { clock, FILTERS, filterTicks, groupTicks, msText, tickContext, type FilterId, type Tick } from "./model";
import { describe, KIND_LABEL, type SentenceContext } from "./sentence";
import { Empty, PanelError, Sentence, SmallChip, StepIcon, VerdictChip } from "./ui";

/** Rendered rows (tick headers plus open steps) at most, so the page stays light however long it runs. */
export const MAX_ROWS = 300;

/** The streaming log, one collapsible row per tick, its steps in order inside. */
export function LiveTrace({ index, className, stream, ctx }: { index: number; className?: string; stream: AgentStream; ctx: SentenceContext }) {
  const [frozen, setFrozen] = useState<AgentEvent[] | null>(null);
  const [off, setOff] = useState<ReadonlySet<FilterId>>(new Set());
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const paused = frozen !== null;
  const shown = frozen ?? stream.events;
  const newSincePause = useMemo(() => {
    if (!frozen) return 0;
    const top = maxId(frozen) ?? 0;
    return stream.events.filter((e) => e.id > top).length;
  }, [frozen, stream.events]);

  const ticks = useMemo(() => groupTicks(shown), [shown]);
  const visible = useMemo(() => filterTicks(ticks, off, errorsOnly), [ticks, off, errorsOnly]);

  // Ticks on screen at first load appear at once; only later ones slide in.
  const initial = useRef<Set<string> | null>(null);
  if (initial.current === null && ticks.length) initial.current = new Set(ticks.map((t) => t.tickId));

  const isOpen = (t: Tick, i: number) => open[t.tickId] ?? (i === 0 || (i < 8 && (t.decision !== null || t.failed)));
  let rows = 0;
  const rendered: { tick: Tick; open: boolean }[] = [];
  for (let i = 0; i < visible.length && rows < MAX_ROWS; i++) {
    const t = visible[i]!;
    const o = isOpen(t, i);
    rendered.push({ tick: t, open: o });
    rows += 1 + (o ? t.steps.length : 0);
  }
  const capped = rendered.length < visible.length;

  const toggle = useCallback((tickId: string, was: boolean) => setOpen((s) => ({ ...s, [tickId]: !was })), []);
  const toggleFilter = (id: FilterId) =>
    setOff((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Tile index={index} label="Live trace" className={cx("flex flex-col", className)}>
      <TileHead title="Live trace" serif>
        <span className="hidden text-[13px] text-sub tabular-nums sm:inline">
          {ticks.length} {ticks.length === 1 ? "tick" : "ticks"} · {shown.length} steps
        </span>
        <button
          type="button"
          onClick={() => setFrozen(paused ? null : stream.events)}
          className="pill pill-secondary !h-10 !gap-1.5 !px-4 !text-[14px]"
          aria-pressed={paused}
        >
          {paused ? <Play size={16} weight="fill" aria-hidden="true" /> : <Pause size={16} weight="fill" aria-hidden="true" />}
          {paused ? "Resume" : "Pause"}
        </button>
      </TileHead>

      <div className="no-scrollbar -mx-6 mt-4 overflow-x-auto px-6 md:-mx-7 md:px-7">
        <div className="flex w-max items-center gap-2" role="group" aria-label="Show steps of these kinds">
          {FILTERS.map((f) => {
            const on = !off.has(f.id);
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleFilter(f.id)}
                className={cx(
                  "h-8 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150",
                  on ? "bg-primary text-on-primary" : "text-sub shadow-[inset_0_0_0_1px_var(--line)] hover:text-ink",
                )}
              >
                {f.label}
              </button>
            );
          })}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
          <button
            type="button"
            aria-pressed={errorsOnly}
            onClick={() => setErrorsOnly((x) => !x)}
            className={cx(
              "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150",
              errorsOnly ? "bg-refuse text-[#0a0a0a]" : "text-sub shadow-[inset_0_0_0_1px_var(--line)] hover:text-ink",
            )}
          >
            <WarningCircle size={15} weight={errorsOnly ? "fill" : "regular"} aria-hidden="true" />
            Errors only
          </button>
        </div>
      </div>

      {paused ? (
        <p className="mt-4 flex items-center justify-between gap-3 rounded-[16px] bg-tile-hi px-4 py-2.5 text-[14px] text-ink">
          <span>
            Paused.{" "}
            <span className="text-sub">
              {newSincePause ? `${newSincePause} new ${newSincePause === 1 ? "step" : "steps"} since you paused.` : "Nothing new yet."}
            </span>
          </span>
          <button type="button" className="more text-[14px]" onClick={() => setFrozen(null)}>
            Resume
          </button>
        </p>
      ) : null}

      <div className="mt-4 max-h-[640px] overflow-y-auto overscroll-contain md:max-h-[720px]" aria-live="off">
        {!stream.loaded ? (
          <Loading label="Loading the trace" className="flex flex-col gap-3">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 py-1.5">
                <Skeleton width={32} height={32} radius="50%" />
                <Skeleton width={70} height={12} radius={4} />
                <Skeleton width={`${30 + ((i * 17) % 40)}%`} height={12} radius={4} />
                <Skeleton className="ml-auto" width={44} height={12} radius={4} />
              </div>
            ))}
          </Loading>
        ) : ticks.length === 0 ? (
          stream.error ? (
            <PanelError>The trace could not load: {stream.error}</PanelError>
          ) : (
            <Empty>No ticks yet: the agent checks every 5 s. Each check shows up here as it runs.</Empty>
          )
        ) : visible.length === 0 ? (
          <Empty>{errorsOnly ? "No errors in the steps held here. Good." : "No steps match these filters."}</Empty>
        ) : (
          <ol className="flex flex-col">
            {rendered.map(({ tick, open: o }) => (
              <TickRow
                key={tick.tickId}
                tick={tick}
                open={o}
                animate={!initial.current?.has(tick.tickId)}
                ctx={ctx}
                onToggle={toggle}
              />
            ))}
          </ol>
        )}
        {stream.loaded && ticks.length > 0 ? (
          <div className="flex flex-col items-center gap-2 py-5 text-[13px] text-sub">
            {capped ? <p>Showing the newest {rendered.length} ticks. Close a few or filter to see more.</p> : null}
            {stream.hasOlder && !capped ? (
              <button type="button" className="pill pill-secondary !h-10 !px-5 !text-[14px]" disabled={stream.loadingOlder} onClick={() => void stream.loadOlder()}>
                {stream.loadingOlder ? "Loading…" : "Load older steps"}
              </button>
            ) : !capped ? (
              <p>That is everything held here (the newest 1000 steps).</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Tile>
  );
}

const TickRow = memo(function TickRow({ tick, open, animate, ctx, onToggle }: { tick: Tick; open: boolean; animate: boolean; ctx: SentenceContext; onToggle: (tickId: string, was: boolean) => void }) {
  const reduce = useReducedMotion();
  const sctx = tickContext(tick, ctx);
  const id = `tick-${tick.tickId}`;
  const lockSkipped = tick.status === "skip";
  return (
    <motion.li
      initial={animate ? { opacity: 0, y: reduce ? 0 : -8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="border-b border-line last:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onToggle(tick.tickId, open)}
        className="group flex w-full items-center gap-3 rounded-[16px] px-2 py-3 text-left transition-colors duration-150 hover:bg-tile-hi md:px-3"
      >
        <StepIcon kind="tick_end" status={tick.failed && tick.status === "ok" ? "fail" : tick.status} size={32} />
        <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="flex items-baseline gap-2">
            <span className="text-[15px] leading-5 font-medium text-ink tabular-nums">{clock(tick.at)}</span>
            <span className="font-mono text-[12px] text-sub" title={tick.tickId}>
              {tick.tickId.slice(0, 8)}
            </span>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {lockSkipped ? (
              <SmallChip>Lock held elsewhere</SmallChip>
            ) : (
              <>
                {tick.cards ? <SmallChip>{tick.cards === 1 ? "1 card" : `${tick.cards} cards`}</SmallChip> : null}
                {tick.triggers ? <SmallChip tone="on">{tick.triggers === 1 ? "Trigger" : `${tick.triggers} triggers`}</SmallChip> : null}
                {tick.decision ? <VerdictChip verdict={tick.decision.detail.verdict} /> : null}
                {tick.failed ? <SmallChip tone="fail">Error</SmallChip> : null}
                {!tick.cards && !tick.decision && !tick.failed ? <span className="text-[13px] text-sub">Nothing to check</span> : null}
              </>
            )}
          </span>
        </span>
        <span className="flex-none text-[13px] text-sub tabular-nums">{msText(tick.durationMs)}</span>
        <CaretDown size={16} aria-hidden="true" className={cx("flex-none text-sub transition-transform duration-200", open ? "rotate-180" : "")} />
      </button>
      {open ? (
        <ol id={id} className="relative mb-3 ml-[23px] flex flex-col border-l border-line pl-0 md:ml-[27px]">
          {tick.steps.map((s) => (
            <Step key={s.id} ev={s} ctx={sctx} />
          ))}
        </ol>
      ) : null}
    </motion.li>
  );
});

function Step({ ev, ctx }: { ev: AgentEvent; ctx: SentenceContext }) {
  return (
    <li className="-ml-[14px] grid grid-cols-[28px_1fr_auto] items-start gap-x-3 py-1.5">
      <StepIcon kind={ev.kind} status={ev.status} />
      <div className="min-w-0 pt-[5px] md:flex md:gap-3">
        <span className="block flex-none text-[12px] leading-[18px] text-sub md:w-[104px] md:text-[13px]">{KIND_LABEL[ev.kind]}</span>
        <span className={cx("block min-w-0 text-[14px] leading-[18px] break-words", ev.status === "skip" ? "text-sub" : "text-ink")}>
          <Sentence parts={describe(ev, ctx)} />
        </span>
      </div>
      <span className="pt-[5px] text-[12px] leading-[18px] text-sub tabular-nums">{ev.ms !== null ? msText(ev.ms) : ""}</span>
    </li>
  );
}
