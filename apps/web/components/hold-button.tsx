"use client";

import { animate, motion, useMotionTemplate, useMotionValue, useReducedMotion, useTransform, type AnimationPlaybackControls } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { TextMorph } from "@/components/tray";
import { cx } from "@/lib/cx";

type Phase = "idle" | "busy" | "done";

interface HoldButtonProps {
  label: string;
  busyLabel: string;
  doneLabel: string;
  /** Runs once the pill is full. Throwing drains the pill so the owner can hold again. */
  onComplete: () => Promise<void>;
  disabled?: boolean;
  /** What holding does, for screen readers ("Hold to sign the 2 HBAR SAUCE buy"). */
  description: string;
  /** How long a full hold takes. */
  holdMs?: number;
  className?: string;
}

/** On release the fill drains quickly and settles, rather than at the hold's even pace. */
export const DRAIN = { duration: 0.2, ease: "easeOut" } as const;

/**
 * Press and hold: the pill fills linearly while held (time passing), drains fast with ease-out on release,
 * and fires `onComplete` only when full. Keyboard: hold Space or Enter.
 */
export function HoldButton({ label, busyLabel, doneLabel, onComplete, disabled, description, holdMs = 1100, className }: HoldButtonProps) {
  const reduce = useReducedMotion();
  const progress = useMotionValue(0);
  const right = useTransform(progress, (p) => `${(1 - p) * 100}%`);
  const clip = useMotionTemplate`inset(0 ${right} 0 0)`;
  const [phase, setPhase] = useState<Phase>("idle");
  const holding = useRef(false);
  const frame = useRef(0);
  const last = useRef(0);
  const drain = useRef<AnimationPlaybackControls | null>(null);
  const run = useRef(onComplete);
  useEffect(() => {
    run.current = onComplete;
  });
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      drain.current?.stop();
    },
    [],
  );

  const locked = disabled || phase !== "idle";

  function release() {
    last.current = 0;
    if (progress.get() > 0) drain.current = animate(progress, 0, DRAIN);
  }

  function tick(t: number) {
    if (!holding.current) return release();
    const dt = last.current ? Math.min(50, t - last.current) : 0;
    last.current = t;
    const next = Math.min(1, progress.get() + dt / holdMs);
    progress.set(next);
    if (next >= 1) {
      holding.current = false;
      last.current = 0;
      void fire();
      return;
    }
    frame.current = requestAnimationFrame(tick);
  }

  async function fire() {
    setPhase("busy");
    try {
      await run.current();
      setPhase("done");
    } catch {
      setPhase("idle");
      release();
    }
  }

  function start() {
    if (locked || holding.current) return;
    holding.current = true;
    drain.current?.stop();
    cancelAnimationFrame(frame.current);
    last.current = 0;
    frame.current = requestAnimationFrame(tick);
  }
  const stop = () => {
    holding.current = false;
  };

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start();
  }
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      start();
    }
  }
  function onKeyUp(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === " " || e.key === "Enter") stop();
  }

  const text = phase === "busy" ? busyLabel : phase === "done" ? doneLabel : label;
  // Reduced motion: the fill fades in place instead of wiping across.
  const fillStyle = reduce ? { opacity: progress } : { clipPath: clip };

  return (
    <button
      type="button"
      aria-label={`${text}. ${description}`}
      aria-busy={phase === "busy"}
      aria-disabled={locked}
      data-phase={phase}
      onPointerDown={onPointerDown}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
      className={cx(
        "relative isolate inline-flex h-11 min-w-[168px] flex-none touch-none items-center justify-center overflow-hidden rounded-full px-6 text-[15px] tracking-[-0.01em] text-accent shadow-[inset_0_0_0_1.5px_var(--accent)] transition-[transform,opacity] duration-150 ease-out select-none active:scale-[0.97] motion-reduce:active:scale-100",
        disabled ? "cursor-default opacity-50" : phase === "idle" ? "cursor-pointer" : "cursor-default",
        className,
      )}
    >
      <span aria-hidden="true" className="relative">
        <TextMorph>{text}</TextMorph>
      </span>
      <motion.span aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-accent text-on-accent" style={fillStyle}>
        <TextMorph>{text}</TextMorph>
      </motion.span>
    </button>
  );
}
