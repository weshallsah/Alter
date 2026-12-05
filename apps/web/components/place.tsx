import type { ReactNode } from "react";
import type { ArtName } from "@/components/art";
import { Illustration, type IllustrationName } from "@/components/illustration";

// The tabs already say where you are, so the title is for screen readers only.
export function Place({ title, children }: { title: string; lede?: string; children?: ReactNode }) {
  return (
    <section aria-labelledby="place-title">
      <h1 id="place-title" className="sr-only">
        {title}
      </h1>
      {children}
    </section>
  );
}

/** A calm state for a place with nothing in it yet: one tile, an illustration, one sentence. `art` is kept for callers; drawings are retired. */
export function PlaceState({
  title,
  hint,
  action,
  illustration,
  lead,
}: {
  art?: ArtName;
  artWidth?: number;
  title: string;
  hint?: string;
  action?: ReactNode;
  illustration?: IllustrationName;
  /** A line above the title, such as whose account this is. */
  lead?: ReactNode;
}) {
  return (
    <div className="tile flex flex-col items-center px-6 py-12 text-center">
      {illustration ? <Illustration name={illustration} size={160} className="mb-6" /> : null}
      {lead ? <div className="mb-4">{lead}</div> : null}
      <p className="max-w-[440px] font-serif text-[26px] leading-[1.2] tracking-[-0.01em] text-balance text-ink">{title}</p>
      {hint ? <p className="mt-3 max-w-[380px] text-[15px] leading-[1.4] tracking-[-0.01em] text-balance text-sub">{hint}</p> : null}
      {action ? <div className="mt-7">{action}</div> : null}
    </div>
  );
}
