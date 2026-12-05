"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";

/** One section of the monitor: a hairline, a title, then its content, on the page itself. Enters once, on mount. */
export function Panel({
  id,
  title,
  aside,
  order = 0,
  className,
  children,
}: {
  id: string;
  title: string;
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
      className={cx("flex min-w-0 flex-col border-t border-hair pt-4", className)}
    >
      <header className="flex min-h-[22px] items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="text-[15px] leading-[20px] font-medium tracking-[-0.01em] text-ink">
            {title}
          </h2>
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
