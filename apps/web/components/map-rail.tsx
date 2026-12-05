"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ART, Art } from "@/components/art";
import { cx } from "@/lib/cx";
import { PLACES, placeIndex } from "@/lib/places";

// Every drawing gets the same visual area so no place looks smaller than another; tall ones stop at a max height.
const RAIL_AREA = 84;
const RAIL_MAX_H = 80;
const railWidth = ([w, h]: readonly [number, number]) => Math.round(w * Math.min(RAIL_AREA / Math.sqrt(w * h), RAIL_MAX_H / h));

export function MapRail() {
  const current = placeIndex(usePathname());
  return (
    <>
      <nav
        aria-label="Places"
        className="fixed top-[128px] left-10 z-30 hidden w-[176px] md:block"
      >
        <ul className="flex flex-col items-center gap-[18px]">
          {PLACES.map((p, i) => {
            const on = i === current;
            return (
              <li key={p.href}>
                <Link
                  href={p.href}
                  aria-current={on ? "page" : undefined}
                  className="group flex flex-col items-center gap-[7px] rounded-[10px] px-1 pt-1 pb-0.5"
                >
                  <Art
                    name={p.part}
                    width={railWidth(ART[p.part])}
                    label={p.alt}
                    priority
                    className={cx(
                      "transition-opacity duration-300 ease-out",
                      on ? "opacity-100" : "opacity-[var(--rail-faded)] group-hover:opacity-55 group-focus-visible:opacity-55",
                    )}
                  />
                  <span
                    className={cx(
                      "text-[13px] leading-4 tracking-[-0.005em] transition-colors duration-300",
                      on ? "text-ink" : "text-grey group-hover:text-sub",
                    )}
                  >
                    {p.label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <nav
        aria-label="Places"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-hair bg-bg pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid h-[64px]" style={{ gridTemplateColumns: `repeat(${PLACES.length}, minmax(0, 1fr))` }}>
          {PLACES.map((p, i) => {
            const on = i === current;
            const [w, h] = ART[p.part];
            const fit = Math.min(54 / w, 24 / h);
            return (
              <li key={p.href} className="flex">
                <Link
                  href={p.href}
                  aria-current={on ? "page" : undefined}
                  className="flex flex-1 flex-col items-center justify-center gap-[5px]"
                >
                  <span
                    className={cx(
                      "flex h-6 items-end transition-opacity duration-300 ease-out",
                      on ? "opacity-100" : "opacity-[var(--rail-faded)]",
                    )}
                  >
                    <Art name={p.part} width={Math.round(w * fit)} label={p.alt} priority />
                  </span>
                  <span className={cx("text-[11px] leading-3 transition-colors duration-300", on ? "text-ink" : "text-grey")}>{p.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
