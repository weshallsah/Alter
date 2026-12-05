"use client";

import { cx } from "@/lib/cx";

/** An on/off switch; the knob slides, the track fills with the primary colour. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Spoken name; the visible label sits beside the switch. */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-[24px] w-[40px] flex-none items-center rounded-full p-[3px] transition-colors duration-200 ease-out disabled:opacity-50",
        checked ? "bg-primary" : "bg-chip-hi",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "size-[18px] rounded-full shadow-[0_1px_2px_rgba(20,20,20,0.18)] transition-transform duration-200 ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none",
          checked ? "translate-x-[16px] bg-on-primary" : "translate-x-0 bg-tray dark:bg-ink",
        )}
      />
    </button>
  );
}
