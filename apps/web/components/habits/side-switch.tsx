"use client";

import { cx } from "@/lib/cx";
import type { TradeSide } from "@/lib/types";

const SIDES: { id: TradeSide; label: string }[] = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];

/** Buy or Sell, as the same round pills the app's other filters use. */
export function SideSwitch({ side, onChange, className }: { side: TradeSide; onChange: (side: TradeSide) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Buy or sell" className={cx("flex gap-2", className)}>
      {SIDES.map((s) => {
        const on = side === s.id;
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(s.id)}
            className={cx(
              "flex h-10 items-center rounded-full px-5 text-[15px] font-medium transition-colors duration-200",
              on ? "bg-primary text-on-primary" : "bg-bg text-ink hover:bg-tile-hi",
            )}
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}
