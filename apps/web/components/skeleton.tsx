import type { CSSProperties } from "react";
import { cx } from "@/lib/cx";

/** A resting block in the exact size of what will replace it. */
export function Skeleton({ className, style, radius }: { className?: string; style?: CSSProperties; radius?: number }) {
  return <span aria-hidden="true" className={cx("skeleton block", className)} style={{ borderRadius: radius, ...style }} />;
}

/** One line of text at a given font size: the box is the line box, the bar is the glyph height. */
export function SkeletonText({ size = 16, lineHeight = 1.4, width = "60%" }: { size?: number; lineHeight?: number; width?: number | string }) {
  return (
    <span aria-hidden="true" className="flex items-center" style={{ height: size * lineHeight }}>
      <Skeleton style={{ height: Math.round(size * 0.72), width }} radius={4} />
    </span>
  );
}

/** A row in a grouped list: round logo, two lines, a figure on the right. Matches the list rows places use. */
export function SkeletonRow() {
  return (
    <div aria-hidden="true" className="flex h-[60px] items-center gap-3">
      <Skeleton className="size-8 flex-none" radius={16} />
      <div className="flex flex-1 flex-col">
        <SkeletonText size={15} width="46%" />
        <SkeletonText size={13} width="28%" />
      </div>
      <SkeletonText size={15} width={56} />
    </div>
  );
}

/** The place's title and lede, then rows; used while a place loads. */
export function PlaceSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading">
      <span className="block h-[37px] md:h-[46px]">
        <Skeleton className="h-[26px] w-[180px] translate-y-[6px] md:h-[32px] md:w-[220px]" radius={6} />
      </span>
      <div className="mt-3">
        <SkeletonText size={16} width="58%" />
      </div>
      <div className="mt-12 flex flex-col md:mt-16">
        {Array.from({ length: rows }, (_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    </div>
  );
}
