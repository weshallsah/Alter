"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { SkeletonRow } from "@/components/skeleton";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import type { DecisionRow, Verdict } from "@/lib/types";
import { verdictColor } from "./decisions-panel";
import { Panel, PanelEmpty } from "./panel";
import { agoText, hbar } from "./scale";
import { RULES, shownExplanation, shownVerdict, VERDICTS, type ActivityCard } from "./types";

type VerdictFilter = Verdict | "all";

const FILTERS: { id: VerdictFilter; label: string }[] = [{ id: "all", label: "All" }, ...VERDICTS.map((v) => ({ id: v.id, label: v.label }))];

function headline(d: DecisionRow): string {
  if (d.event === "approved") return "You signed";
  if (d.event === "rejected") return "You declined";
  return VERDICTS.find((v) => v.id === shownVerdict(d).verdict)!.label;
}

/** Every decision for your vault, newest first, as the agent wrote it to HCS. */
export function LogPanel({
  data,
  error,
  cards,
  now,
  order,
  className,
}: {
  data: DecisionRow[] | null;
  error: string | null;
  cards: ActivityCard[];
  now: number;
  order: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const advanced = useAdvanced();
  const [verdict, setVerdict] = useState<VerdictFilter>("all");
  const [card, setCard] = useState<string>("all");
  // Filters are an Advanced tool; Simple is the plain feed.
  const rows = advanced ? (data ?? []).filter((d) => (verdict === "all" || shownVerdict(d).verdict === verdict) && (card === "all" || d.card.id === card)) : (data ?? []);
  const cardOptions = [...new Map([...cards.map((c) => [c.id, c.sentence] as const), ...(data ?? []).map((d) => [d.card.id, d.card.sentence] as const)])];

  return (
    <Panel id="log" title="Log" order={order} className={className}>
      {advanced ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Show decisions" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => {
              const on = verdict === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setVerdict(f.id)}
                  className={cx(
                    "flex h-[28px] items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors duration-200",
                    on ? "bg-ink text-bg" : "bg-chip text-sub hover:bg-chip-hi hover:text-ink",
                  )}
                >
                  {f.id !== "all" ? <span aria-hidden="true" className="size-[7px] rounded-full" style={{ background: verdictColor(f.id) }} /> : null}
                  {f.label}
                </button>
              );
            })}
          </div>
          {cardOptions.length > 1 ? (
            <label className="relative min-w-0 flex-1 basis-[180px]">
              <span className="sr-only">Show decisions of one card</span>
              <select
                value={card}
                onChange={(e) => setCard(e.target.value)}
                className="h-[28px] w-full cursor-pointer appearance-none truncate rounded-full bg-chip pr-8 pl-3 text-[13px] text-sub outline-none hover:bg-chip-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                <option value="all">All cards</option>
                {cardOptions.map(([id, sentence]) => (
                  <option key={id} value={id}>
                    {sentence}
                  </option>
                ))}
              </select>
              <svg aria-hidden="true" viewBox="0 0 12 12" className="pointer-events-none absolute top-1/2 right-3 size-2.5 -translate-y-1/2 text-grey">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </label>
          ) : null}
        </div>
      ) : null}

      <p className="mt-1 min-h-[18px] text-[13px] leading-[18px] text-[var(--refuse)]" role="status">
        {error && data ? "Couldn't refresh the log just now. Showing the last entries." : error ?? ""}
      </p>

      <div className="log-scroll -mr-3 min-h-0 flex-1 overflow-y-auto pr-3">
        {!data ? (
          <div>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : data.length === 0 ? (
          <PanelEmpty className="min-h-[220px]" title="No decisions yet." />
        ) : rows.length === 0 ? (
          <PanelEmpty className="min-h-[160px]" title="Nothing matches these filters." />
        ) : (
          <ul className="flex flex-col" aria-live="polite" aria-relevant="additions">
            <AnimatePresence initial={false} mode="popLayout">
              {rows.map((d) => (
                <motion.li
                  key={d.id}
                  layout={reduce ? false : "position"}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, transform: "translateY(-10px) scale(0.98)" }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, transform: "translateY(0px) scale(1)" }}
                  exit={{ opacity: 0, transition: exitFast }}
                  transition={spring}
                  className="border-b border-hair py-3 last:border-0"
                >
                  <LogRow d={d} now={now} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </Panel>
  );
}

function LogRow({ d, now }: { d: DecisionRow; now: number }) {
  const amount = `${hbar(d.intent.amountIn)} HBAR of ${d.intent.tokenOutSymbol ?? d.intent.tokenOut}`;
  const shown = shownVerdict(d);
  const rule = shown.rule ? (RULES[shown.rule] ?? shown.rule) : null;
  const advanced = useAdvanced();
  return (
    <>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2 flex-none rounded-full" style={{ background: verdictColor(shown.verdict) }} />
        <span className="text-[14px] font-medium tracking-[-0.005em] text-ink">{headline(d)}</span>
        <span className="truncate text-[13px] text-sub">{rule ? `${rule} · ${amount}` : amount}</span>
        <time dateTime={d.createdAt} className="ml-auto flex-none text-[12px] text-grey" title={new Date(d.createdAt).toLocaleString()}>
          {agoText(now - Date.parse(d.createdAt))}
        </time>
      </div>
      <p className={cx("mt-1 pl-4 text-[13px] leading-[18px] text-sub", !advanced && "line-clamp-2")}>{shownExplanation(d)}</p>
      {advanced && d.checks.length ? (
        <ul className="mt-1.5 flex flex-col gap-0.5 pl-4 font-mono text-[11.5px] leading-4">
          {d.checks.map((c) => (
            <li key={c.name} className="flex gap-2">
              <span className={c.pass ? "text-sub" : "text-[var(--refuse)]"}>{c.pass ? "pass" : "fail"}</span>
              <span className="text-ink">{c.name}</span>
              <span className="truncate text-grey">{c.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 pl-4 font-mono text-[11.5px]">
        {d.hcsUrl && d.hcsSequence !== null ? (
          <a href={d.hcsUrl} target="_blank" rel="noreferrer" className="more">
            HCS #{d.hcsSequence} ›
          </a>
        ) : (
          <span className="text-grey">Not on HCS yet</span>
        )}
        {d.txUrl ? (
          <a href={d.txUrl} target="_blank" rel="noreferrer" className="more">
            {shown.rule === "onchain_rejected" ? "Rejected trade" : "Trade"} ›
          </a>
        ) : null}
        {advanced && d.txId ? (
          <span className="text-grey">
            {d.txId}
            {d.txStatus ? ` · ${d.txStatus}` : ""}
          </span>
        ) : null}
      </div>
    </>
  );
}
