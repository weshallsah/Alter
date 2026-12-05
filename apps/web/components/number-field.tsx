"use client";

import { useEffect, useId, useRef } from "react";

/** A large borderless number on a tinted field; the number is the hero, the unit sits beside it in grey. */
export function NumberField({
  label,
  unit,
  value,
  onChange,
  hint,
  invalid,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  invalid?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  // The tray focuses itself on open; take focus once its grow has settled.
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus({ preventScroll: true }), 260);
    return () => clearTimeout(t);
  }, []);

  return (
    <div>
      <label
        htmlFor={id}
        className="block rounded-[16px] bg-field px-4 pt-3 pb-3.5 outline-offset-2 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-accent"
      >
        <span className="block text-[13px] leading-4 text-sub">{label}</span>
        <span className="mt-1 flex items-baseline gap-2">
          <input
            ref={ref}
            id={id}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid || undefined}
            value={value}
            onChange={(e) => onChange(e.target.value.replace(",", "."))}
            placeholder="0"
            className="w-full min-w-0 bg-transparent text-[44px] leading-[52px] font-medium tracking-[-0.03em] text-ink tabular-nums outline-none placeholder:text-grey"
          />
          <span className="flex-none text-[17px] text-sub">{unit}</span>
        </span>
      </label>
      {hint ? <p className="mt-2 px-1 text-[13px] leading-[1.4] text-sub">{hint}</p> : null}
    </div>
  );
}
