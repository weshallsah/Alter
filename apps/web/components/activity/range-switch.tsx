"use client";

import { motion } from "motion/react";
import { useRef } from "react";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import { RANGES, type Range } from "./types";

/** 1h / 24h / 7d for every panel at once. A radio group: arrow keys move, the pill slides. */
export function RangeSwitch({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (dir: number) => {
    const i = RANGES.findIndex((r) => r.id === value);
    const next = RANGES[(i + dir + RANGES.length) % RANGES.length]!;
    onChange(next.id);
    refs.current[RANGES.indexOf(next)]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label="Time range for every panel"
      className="relative inline-flex h-[34px] items-center rounded-full bg-chip p-[3px]"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") (e.preventDefault(), move(1));
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") (e.preventDefault(), move(-1));
      }}
    >
      {RANGES.map((r, i) => {
        const on = r.id === value;
        return (
          <button
            key={r.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={r.spoken}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(r.id)}
            className={cx(
              "relative h-[28px] min-w-[52px] rounded-full px-3 text-[13.5px] leading-none tracking-[-0.005em] transition-colors duration-200",
              on ? "text-ink" : "text-sub hover:text-ink",
            )}
          >
            {on ? (
              <motion.span
                layoutId="range-pill"
                transition={spring}
                className="absolute inset-0 rounded-full bg-tray shadow-[0_1px_2px_rgba(20,20,20,0.08)] dark:bg-chip-hi dark:shadow-none"
                style={{ borderRadius: 999 }}
              />
            ) : null}
            <span className="relative">{r.label}</span>
          </button>
        );
      })}
    </div>
  );
}
