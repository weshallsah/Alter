import Link from "next/link";

/** A 2×2 rounded-square glyph and "Alter". */
export function Wordmark() {
  return (
    <Link href="/dashboard" aria-label="Alter" className="flex flex-none items-center gap-2.5 rounded-lg text-[26px] leading-none font-semibold tracking-[-0.035em] text-ink md:text-[32px]">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[22px] md:size-[26px]" fill="currentColor">
        <rect x="1" y="1" width="10" height="10" rx="3" />
        <rect x="13" y="1" width="10" height="10" rx="5" />
        <rect x="1" y="13" width="10" height="10" rx="5" />
        <rect x="13" y="13" width="10" height="10" rx="3" />
      </svg>
      Alter
    </Link>
  );
}
