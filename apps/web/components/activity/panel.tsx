"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";

/** One panel of the grid: a title, at most one short line of help, then its content. Enters once, on mount. */
export function Panel({
  id,
  title,
  hint,
  aside,
  order = 0,
  className,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  aside?: ReactNode;
  /** Position in the entrance stagger. */
  order?: number;
  className?: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.section
      aria-labelledby={`${id}-title`}
      initial={reduce ? { opacity: 0 } : { opacity: 0, transform: "translateY(8px)" }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, transform: "translateY(0px)" }}
      transition={{ ...spring, delay: Math.min(order, 8) * 0.04 }}
      className={cx("flex min-w-0 flex-col rounded-[20px] bg-tray px-5 pt-[18px] pb-5 md:px-6 md:pt-5 md:pb-6", className)}
    >
      <header className="flex min-h-[22px] items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="text-[15px] leading-[20px] font-medium tracking-[-0.01em] text-ink">
            {title}
          </h2>
          {hint ? <p className="mt-0.5 text-[13px] leading-[18px] tracking-[-0.005em] text-grey">{hint}</p> : null}
        </div>
        {aside ? <div className="flex flex-none items-center">{aside}</div> : null}
      </header>
      {children}
    </motion.section>
  );
}

/** A panel's honest empty state: what would be here, and why it is not yet. */
export function PanelEmpty({ title, hint, className }: { title: string; hint?: string; className?: string }) {
  return (
    <div className={cx("flex flex-1 flex-col items-center justify-center px-4 text-center", className)}>
      <p className="text-[15px] leading-[1.35] tracking-[-0.01em] text-balance text-text2">{title}</p>
      {hint ? <p className="mt-1 max-w-[340px] text-[13px] leading-[1.4] text-balance text-grey">{hint}</p> : null}
    </div>
  );
}
