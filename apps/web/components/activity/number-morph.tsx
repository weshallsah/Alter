import { cx } from "@/lib/cx";

const DIGITS = "0123456789";

/**
 * A number that rolls to its new value digit by digit instead of jumping. Slots are keyed from
 * the right, so units stay put when the number gains a digit. Pass the formatted string.
 */
export function NumberMorph({ value, className }: { value: string; className?: string }) {
  const chars = [...value];
  return (
    <span className={cx("odo", className)}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="odo-row">
        {chars.map((ch, i) => {
          const key = chars.length - i;
          const d = DIGITS.indexOf(ch);
          if (d < 0)
            return (
              <span key={`c${key}`} className="odo-char">
                {ch === " " ? " " : ch}
              </span>
            );
          return (
            <span key={`d${key}`} className="odo-slot">
              <span className="odo-strip" style={{ transform: `translateY(${-d * 1.25}em)` }}>
                {DIGITS.split("").map((n, k) => (
                  <span key={n} data-on={k === d ? "" : undefined}>
                    {n}
                  </span>
                ))}
              </span>
              <span className="odo-ghost">{ch}</span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
