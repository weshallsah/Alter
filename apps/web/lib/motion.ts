import type { Transition } from "motion/react";

export const spring: Transition = { type: "spring", duration: 0.35, bounce: 0 };
export const traySpring: Transition = { type: "spring", duration: 0.4, bounce: 0 };
export const exitFast: Transition = { duration: 0.15, ease: [0.19, 1, 0.22, 1] };
