"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { cx } from "@/lib/cx";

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
        {unit ? <span className="text-[14px] font-normal tracking-normal text-sub">{`\u2009${unit}`}</span> : null}
      </dd>
    </div>
  );
}
