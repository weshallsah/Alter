"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { RollingNumber } from "@/components/rolling-number";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";

/** A soft grey tile; tiles fade up 8px in turn as the dashboard first appears. */
export function Tile({
  index = 0,
  className,
  label,
  children,
  ...rest
}: {
  index?: number;
  className?: string;
  label?: string;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <motion.section
      {...rest}
      aria-label={label}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { ...spring, delay: index * 0.04 } }}
      className={cx("tile", className)}
    >
      {children}
    </motion.section>
  );
}

/** A tile's title on the left, an optional chip or link on the right. */
export function TileHead({ title, serif, children, className }: { title: ReactNode; serif?: boolean; children?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex min-h-8 items-start justify-between gap-3", className)}>
      <h2 className={cx(serif ? "serif-title" : "tile-title", "text-ink")}>{title}</h2>
      {children ? <div className="flex flex-none items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function Chip({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <span className="chip-outline text-ink" aria-label={label}>
      {children}
    </span>
  );
}

/** USD large in serif, ETH beneath in small grey sans. */
export function Money({ usd, eth, hero, sub, size = 44, className }: { usd: string | null; eth: string; /** With no USD price (always, on Base Sepolia) the ETH amount is the big figure. */ hero?: string; /** The grey line to use instead of `eth` when `hero` takes the top. */ sub?: string; size?: 56 | 44 | 40 | 32; className?: string }) {
  return (
    <div className={className}>
      <p className="money text-ink" style={{ fontSize: size, lineHeight: `${Math.round(size * 1.12)}px` }}>
        {usd ? <RollingNumber value={usd} /> : hero ? <RollingNumber value={hero} /> : <span className="text-sub">–</span>}
      </p>
      <p className="mt-1 text-[15px] leading-5 text-sub tabular-nums">{!usd && hero && sub ? sub : eth}</p>
    </div>
  );
}
