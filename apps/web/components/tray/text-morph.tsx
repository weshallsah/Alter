"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId } from "react";
import { spring } from "@/lib/motion";

/**
 * A label that morphs by shared letters: letters both words share slide to their new place,
 * the rest fade out or in ("Continue" → "Connecting").
 */
export function TextMorph({ children, className }: { children: string; className?: string }) {
  const scope = useId();
  const seen = new Map<string, number>();
  const letters = [...children].map((ch) => {
    const n = (seen.get(ch) ?? 0) + 1;
    seen.set(ch, n);
    return { ch, key: `${scope}-${ch}-${n}` };
  });

  return (
    <span className={className} style={{ position: "relative", display: "inline-flex", whiteSpace: "pre" }}>
      <span className="sr-only">{children}</span>
      <AnimatePresence mode="popLayout" initial={false}>
        {letters.map(({ ch, key }) => (
          <motion.span
            key={key}
            aria-hidden="true"
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { ...spring, delay: 0.04 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={spring}
            style={{ display: "inline-block" }}
          >
            {ch === " " ? " " : ch}
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}
