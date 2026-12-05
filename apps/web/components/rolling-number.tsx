"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { spring } from "@/lib/motion";

/** The number inside a figure like "$12.08" or "-1.5 HBAR", for the roll direction; null when there is none. */
export function numberIn(text: string): number | null {
  const m = text.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * A figure whose digits roll to the new value: up when it grows, down when it shrinks.
 * Digits line up from the right, so "$9.99" to "$10.00" rolls each place. Reduced motion crossfades instead.
 * The rolling digits can't be selected, so copying the figure gives the value once.
 */
export function RollingNumber({ value, className }: { value: string | number; className?: string }) {
  const text = String(value);
  const reduce = useReducedMotion();
  const [prev, setPrev] = useState(text);
  const [dir, setDir] = useState(1);
  if (text !== prev) {
    const a = numberIn(prev);
    const b = numberIn(text);
    setPrev(text);
    setDir(a !== null && b !== null && b < a ? -1 : 1);
  }
  const chars = text.split("");

  return (
    <span className={className} style={{ display: "inline-flex", position: "relative", whiteSpace: "pre" }}>
      <span className="sr-only">{text}</span>
      {chars.map((ch, i) => {
        const place = chars.length - i;
        if (!/\d/.test(ch)) {
          return (
            <span key={`s${place}`} aria-hidden="true" style={{ userSelect: "none" }}>
              {ch}
            </span>
          );
        }
        return (
          <span key={`d${place}`} aria-hidden="true" style={{ position: "relative", display: "inline-block", overflow: "hidden", userSelect: "none" }}>
            <AnimatePresence initial={false} mode="popLayout" custom={dir}>
              <motion.span
                key={ch}
                custom={dir}
                style={{ display: "inline-block" }}
                variants={{
                  enter: (k: number) => (reduce ? { opacity: 0 } : { y: `${k * 100}%`, opacity: 0 }),
                  center: { y: 0, opacity: 1 },
                  exit: (k: number) => (reduce ? { opacity: 0 } : { y: `${k * -100}%`, opacity: 0 }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={spring}
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}
