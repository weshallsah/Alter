"use client";

import { motion, useReducedMotion } from "motion/react";
import { cx } from "@/lib/cx";

export type IllustrationName =
  | "ask"
  | "card-armed"
  | "charter"
  | "chat"
  | "deposit"
  | "error"
  | "habits-read"
  | "no-vault"
  | "revoke-key"
  | "sending"
  | "success"
  | "vault-created"
  | "wallet-wait"
  | "watching"
  | "welcome"
  | "withdraw";

const ENTER = { duration: 0.22, ease: "easeOut" } as const;

/**
 * A decorative 3D clay illustration from public/illustrations: modal 112–128, empty states 160, tile corners 96.
 * It fades in from 0.96 once per mount (opacity only under reduced motion). `eager` for modals, lazy elsewhere.
 */
export function Illustration({ name, size = 160, eager, className }: { name: IllustrationName; size?: number; eager?: boolean; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.img
      src={`/illustrations/${name}.webp`}
      alt=""
      width={size}
      height={size}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      data-illustration={name}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={ENTER}
      className={cx("pointer-events-none flex-none select-none", className)}
      style={{ width: size, height: size }}
    />
  );
}
