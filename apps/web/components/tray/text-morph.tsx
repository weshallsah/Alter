"use client";

import { AnimatePresence, motion } from "motion/react";

/** A label that crossfades as a whole word when it changes ("Continue" → "Connecting"). */
export function TextMorph({ children, className }: { children: string; className?: string }) {
  return (
    <span className={className} style={{ position: "relative", display: "inline-grid", whiteSpace: "pre" }}>
      <span className="sr-only">{children}</span>
      <AnimatePresence initial={false}>
        <motion.span
          key={children}
          aria-hidden="true"
          style={{ gridArea: "1 / 1", justifySelf: "center" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.18, ease: "easeOut" } }}
          exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeOut" } }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
