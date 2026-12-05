import type { ReactNode } from "react";
import { Art, type ArtName } from "@/components/art";

// The rail already says where you are, so the title is for screen readers only.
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

/** A calm state for a place with nothing in it yet: one drawing, one sentence. */
export function PlaceState({
  art,
  artWidth = 200,
  title,
  hint,
  action,
}: {
  art: ArtName;
  artWidth?: number;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center pt-2 text-center">
      <Art name={art} width={artWidth} />
      <p className="mt-8 max-w-[440px] text-[17px] leading-[1.35] tracking-[-0.01em] text-balance text-ink">{title}</p>
      {hint ? <p className="mt-2 max-w-[380px] text-[15px] leading-[1.4] tracking-[-0.01em] text-balance text-sub">{hint}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
