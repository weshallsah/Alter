"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { cx } from "@/lib/cx";

const LOGOS: Record<string, string> = { SAUCE: "/tokens/sauce.png", WBTC: "/tokens/wbtc.png", HBAR: "/tokens/hbar.png" };

/** The token's real logo when Alter has it; otherwise nothing (never a letter tile). */
export function TokenLogo({ symbol, size = 28 }: { symbol: string; size?: number }) {
  const src = LOGOS[symbol.toUpperCase()];
  if (!src) return null;
  return <img src={src} alt="" width={size} height={size} className="flex-none rounded-full" style={{ width: size, height: size }} />;
}

/** A "Label ›" text button that opens a section below it, with the chevron turning. */
export function Disclosure({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={className}>
      <button type="button" className="more rounded text-[14px]" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label}
        <motion.span aria-hidden="true" className="inline-block" animate={{ rotate: open ? 90 : 0 }}>
          ›
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            id={id}
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.18, ease: [0.19, 1, 0.22, 1] } }}
            className="overflow-hidden"
          >
            <div className="pt-2">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function Figure({ label, value, unit, className }: { label: string; value: ReactNode; unit?: string; className?: string }) {
  return (
    <div className={cx("flex flex-col", className)}>
      <dt className="order-2 text-[13px] leading-[18px] text-sub">{label}</dt>
      <dd className="order-1 text-[20px] leading-[28px] font-medium tracking-[-0.02em] text-ink tabular-nums">
        {value}
        {unit ? <span className="ml-1 text-[14px] font-normal tracking-normal text-grey">{unit}</span> : null}
      </dd>
    </div>
  );
}
