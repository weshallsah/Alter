import type { ReactNode } from "react";
import { Art, type ArtName } from "@/components/art";

export function Place({ title, lede, children }: { title: string; lede?: string; children?: ReactNode }) {
  return (
    <section aria-labelledby="place-title">
      <h1 id="place-title" className="text-[36px] leading-[1.04] font-medium tracking-[-0.03em] text-ink md:text-[44px]">
        {title}
      </h1>
      {lede ? <p className="mt-3 text-[16px] leading-[1.4] tracking-[-0.01em] text-pretty text-sub">{lede}</p> : null}
      <div className="mt-12 md:mt-16">{children}</div>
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
