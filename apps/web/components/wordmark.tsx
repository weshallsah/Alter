import Link from "next/link";

/** The landing's wordmark: the ɒ glyph (bar and ring) followed by "lter". */
export function Wordmark() {
  return (
    <Link href="/dashboard" aria-label="Alter" className="flex flex-none items-center rounded-lg text-[28px] leading-none font-semibold tracking-[-0.035em] text-ink md:text-[34px]">
      <svg viewBox="4.8 5.9 15.6 14.2" aria-hidden="true" className="mr-[0.05em] h-[0.52em] w-auto overflow-visible">
        <circle cx="13.9" cy="13" r="5.6" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <rect x="4.8" y="5.9" width="2.4" height="14.2" fill="currentColor" />
      </svg>
      lter
    </Link>
  );
}
