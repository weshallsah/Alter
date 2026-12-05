"use client";

import { cx } from "@/lib/cx";
import type { TradeSide } from "@/lib/types";

/** One choice of a row of round pills, the style the app's filters use. */
export interface Choice<T extends string> {
  id: T;
  label: string;
  /** Read by screen readers in place of the label, e.g. a token's full name and ID. */
  ariaLabel?: string;
}

/** A radiogroup of round pills: one is on. Used for Buy or Sell and for picking a token, so both look the same. */
export function ChoiceGroup<T extends string>({
  label,
  choices,
  value,
  onChange,
  className,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("flex flex-wrap gap-2", className)}>
      {choices.map((c) => {
        const on = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.ariaLabel}
            onClick={() => onChange(c.id)}
            className={cx(
              "flex h-10 items-center rounded-full px-5 text-[15px] font-medium transition-colors duration-200",
              on ? "bg-primary text-on-primary" : "bg-bg text-ink hover:bg-tile-hi",
            )}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

const SIDES: Choice<TradeSide>[] = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];

/** Buy or Sell, as the same round pills the app's other filters use. */
export function SideSwitch({ side, onChange, className }: { side: TradeSide; onChange: (side: TradeSide) => void; className?: string }) {
  return <ChoiceGroup label="Buy or sell" choices={SIDES} value={side} onChange={onChange} className={className} />;
}
