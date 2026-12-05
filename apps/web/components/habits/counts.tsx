"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

/** A number whose digits roll to the new value: up when it grows, down when it shrinks. */
export function RollingNumber({ value, className }: { value: number; className?: string }) {
  const [prev, setPrev] = useState(value);
  const [dir, setDir] = useState(0);
  if (value !== prev) {
    setPrev(value);
    setDir(value > prev ? 1 : -1);
  }
  const digits = String(value).split("");

  return (
    <span className={className} style={{ display: "inline-flex", position: "relative" }}>
      <span className="sr-only">{value}</span>
      {digits.map((d, i) => {
        const place = digits.length - i;
        return (
          <span key={place} aria-hidden="true" style={{ position: "relative", display: "inline-block", overflow: "hidden" }}>
            <AnimatePresence initial={false} mode="popLayout" custom={dir}>
              <motion.span
                key={d}
                custom={dir}
                style={{ display: "inline-block" }}
                variants={{
                  enter: (k: number) => ({ y: k * 18, opacity: 0, filter: "blur(2px)" }),
                  center: { y: 0, opacity: 1, filter: "blur(0px)" },
                  exit: (k: number) => ({ y: k * -18, opacity: 0, filter: "blur(2px)", transition: { duration: 0.14 } }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
              >
                {d}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

/** Matched, extra, missed: the replay's three counts, large. */
export function ReplayCounts({ matched, extra, missed, realTrades }: { matched: number; extra: number; missed: number; realTrades: number }) {
  const items = [
    { key: "matched", label: "Matched", value: matched, hint: "fires you also bought on" },
    { key: "extra", label: "Extra", value: extra, hint: "fires with no buy of yours" },
    { key: "missed", label: "Missed", value: missed, hint: `of your ${realTrades} buys` },
  ];
  return (
    <dl className="grid grid-cols-3 gap-4" data-testid="replay-counts">
      {items.map((it) => (
        <div key={it.key} className="flex flex-col" data-count={it.key} data-value={it.value}>
          <dt className="order-2 text-[13px] leading-[18px] text-sub">{it.label}</dt>
          <dd className="order-1 text-[44px] leading-[1.05] font-medium tracking-[-0.03em] text-ink tabular-nums md:text-[56px]">
            <RollingNumber value={it.value} />
          </dd>
          <dd className="order-3 text-[12px] leading-[16px] text-grey">{it.hint}</dd>
        </div>
      ))}
    </dl>
  );
}
