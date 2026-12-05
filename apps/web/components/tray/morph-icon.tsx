"use client";

import { motion } from "motion/react";
import { spring } from "@/lib/motion";

// Both shapes are two three-point strokes, so each stroke's points travel to the other shape.
const CLOSE = ["M6.5 6.5L12 12L17.5 17.5", "M17.5 6.5L12 12L6.5 17.5"];
const BACK = ["M11.5 6L5.5 12L11.5 18", "M18.5 12L12 12L5.5 12"];

/** ✕ on the first step of a tray, ← after; one icon that morphs between the two. */
export function CloseBackIcon({ back }: { back: boolean }) {
  const d = back ? BACK : CLOSE;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <motion.path initial={false} animate={{ d: d[0] }} transition={spring} />
      <motion.path initial={false} animate={{ d: d[1] }} transition={spring} />
    </svg>
  );
}
