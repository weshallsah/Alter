"use client";

import { AnimatePresence, motion } from "motion/react";
import { cx } from "@/lib/cx";
import type { Stage } from "./use-habits";

/** The three real steps of Learn, in plain words, each ticked off with what it found. */
export function ReadingStages({ stages, mine }: { stages: Stage[]; mine: boolean }) {
  return (
    <ol role="status" aria-live="polite" aria-label="Reading history" className="flex flex-col">
      {stages.map((s) => (
        <li key={s.key} className="flex min-h-[56px] items-start gap-4 py-2">
          <StageMark state={s.state} />
          <div className="min-w-0 flex-1">
            <p className={cx("text-[16px] leading-[1.4] tracking-[-0.01em] transition-colors duration-200", s.state === "waiting" ? "text-sub" : "text-ink")}>
              {s.key === "history" ? (mine ? "Finding your trades" : "Finding their trades") : s.label}
            </p>
            <p className="min-h-[18px] text-[13px] leading-[18px] text-sub">
              <AnimatePresence initial={false} mode="popLayout">
                {s.detail ? (
                  <motion.span key={s.detail} className="block" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    {s.detail}
                  </motion.span>
                ) : null}
              </AnimatePresence>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function StageMark({ state }: { state: Stage["state"] }) {
  return (
    <span aria-label={state} className="relative mt-[3px] flex size-[18px] flex-none items-center justify-center">
      <AnimatePresence initial={false} mode="popLayout">
        {state === "active" ? (
          <motion.span
            key="spin"
            className="absolute inset-[1px] animate-spin rounded-full border-2 border-line border-t-ink motion-reduce:animate-none"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
        ) : state === "done" ? (
          <motion.svg
            key="done"
            viewBox="0 0 24 24"
            className="absolute inset-0 text-ink"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3, ease: [0.19, 1, 0.22, 1] }} />
          </motion.svg>
        ) : state === "error" ? (
          <motion.svg
            key="err"
            viewBox="0 0 24 24"
            className="absolute inset-0 text-refuse"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <path d="M7 7l10 10M17 7L7 17" />
          </motion.svg>
        ) : (
          <motion.span key="wait" className="absolute inset-[5px] rounded-full bg-line" initial={{ opacity: 0 }} animate={{ opacity: state === "skipped" ? 0.5 : 1 }} />
        )}
      </AnimatePresence>
    </span>
  );
}
