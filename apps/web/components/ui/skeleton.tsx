"use client";

import type { ComponentPropsWithRef, CSSProperties } from "react";

/*
 * Skeleton – from AffectUI (MIT, affectui.com/components/skeleton), restyled to Alter's tokens: the sheen gradient is
 * replaced by a soft breathe, and the fill sits one step above the tile it is on.
 * Loading wraps the skeletons of one area, tells screen readers it is busy and fades them in a beat late, so a fast
 * load never flashes them.
 */

type Length = number | string;

export type SkeletonProps = Omit<ComponentPropsWithRef<"span">, "children"> & {
  width?: Length;
  height?: Length;
  /** Corner radius – px, "50%" for a circle */
  radius?: Length;
  /** Sits the shape in a box as tall as the text line it replaces (true = 1lh, or a length) */
  line?: boolean | Length;
};

export function Skeleton({ width = "100%", height = 12, radius, line, className, style, ...rest }: SkeletonProps) {
  const bar = (
    <span
      {...(line ? {} : rest)}
      className={["ui-skl", line ? null : className].filter(Boolean).join(" ")}
      style={{ width, height, borderRadius: radius, ...(line ? null : style) }}
      aria-hidden="true"
    />
  );
  return (
    <>
      <style href="ui-skeleton" precedence="default">
        {css}
      </style>
      {line ? (
        <span
          {...rest}
          className={["ui-skl__line", className].filter(Boolean).join(" ")}
          style={{ height: line === true ? "1lh" : line, ...style } as CSSProperties}
          aria-hidden="true"
        >
          {bar}
        </span>
      ) : (
        bar
      )}
    </>
  );
}

export type LoadingProps = Omit<ComponentPropsWithRef<"div">, "role"> & {
  /** What loads, for screen readers – "Loading your vault" */
  label?: string;
};

/** Wraps the skeletons of one area: role="status" with aria-busy, and a fade-in after 150ms. */
export function Loading({ label = "Loading", className, children, ...rest }: LoadingProps) {
  return (
    <div {...rest} className={["ui-skl-loading", className].filter(Boolean).join(" ")} role="status" aria-busy="true" aria-label={label}>
      <style href="ui-skeleton" precedence="default">
        {css}
      </style>
      {children}
    </div>
  );
}

const css = /* css */ `
.ui-skl {
  position: relative;
  display: block;
  flex: none;
  box-sizing: border-box;
  max-width: 100%;
  overflow: hidden;
  border-radius: 8px;
  background: var(--tile-hi);
  animation: ui-skl-breathe 1.6s ease-in-out infinite;
}
@keyframes ui-skl-breathe { 50% { opacity: 0.55; } }
.ui-skl__line { display: flex; align-items: center; min-width: 0; max-width: 100%; }
.ui-skl-loading { --ui-skl-delay: 150ms; animation: ui-skl-in 300ms ease var(--ui-skl-delay) both; }
@keyframes ui-skl-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .ui-skl { animation: none; }
}
`;
