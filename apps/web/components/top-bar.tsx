"use client";

import { Bell, MagnifyingGlass } from "@phosphor-icons/react";
import { LayoutGroup, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { Wordmark } from "@/components/wordmark";
import { useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import { ALL_PLACES, PLACES, placeIndex } from "@/lib/places";
import { useVaultState } from "@/lib/vault-state";

export function TopBar() {
  return (
    <header className="flex h-[72px] items-center gap-4 md:h-[88px]">
      <Wordmark />
      <div className="hidden min-w-0 flex-1 justify-center lg:flex">
        <NavTabs layout="bar" />
      </div>
      <div className="ml-auto flex flex-none items-center gap-2 lg:ml-0 md:gap-3">
        <SearchMenu />
        <BellButton />
        <ConnectTray place="bar" />
      </div>
    </header>
  );
}

/** The place tabs: centred pills on desktop, a scrolling row under the bar on phone. */
export function NavTabs({ layout }: { layout: "bar" | "row" }) {
  const pathname = usePathname();
  const advanced = useAdvanced();
  const waiting = useVaultState().pending?.length ?? 0;
  const group = useId();
  const tabs = PLACES.filter((p) => !p.advanced || advanced);
  const current = ALL_PLACES[placeIndex(pathname)]?.href;
  const row = useRef<HTMLElement>(null);
  // On phone, a fade on the edge that still has tabs past it, so a cut-off pill reads as scrollable.
  const [fade, setFade] = useState<"none" | "left" | "right" | "both">("none");
  const measure = () => {
    const nav = row.current;
    if (!nav || layout !== "row") return;
    const left = nav.scrollLeft > 4;
    const right = nav.scrollWidth - nav.clientWidth - nav.scrollLeft > 4;
    setFade(left && right ? "both" : left ? "left" : right ? "right" : "none");
  };
  // On phone the active pill may sit past the edge; bring it into view.
  useEffect(() => {
    if (layout !== "row") return;
    const nav = row.current;
    const on = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !on) return;
    const center = () => nav.scrollTo({ left: on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2 });
    center();
    measure();
    // Widths change as the font, the Agent tab and the Approvals count arrive.
    const ro = new ResizeObserver(() => {
      center();
      measure();
    });
    ro.observe(nav.firstElementChild ?? nav);
    return () => ro.disconnect();
  }, [layout, current]);
  return (
    <nav
      ref={row}
      aria-label="Places"
      onScroll={measure}
      className={cx("relative", layout === "row" && "no-scrollbar overflow-x-auto")}
      style={
        fade === "none"
          ? undefined
          : {
              maskImage: `linear-gradient(to right, ${fade === "right" ? "#000" : "transparent"} 0, #000 28px, #000 calc(100% - 28px), ${fade === "left" ? "#000" : "transparent"} 100%)`,
            }
      }
    >
      <LayoutGroup id={group}>
        <ul className={cx("flex items-center gap-2", layout === "row" && "w-max px-4")}>
          {tabs.map((p) => {
            const on = p.href === current;
            const count = p.href === "/approvals" ? waiting : 0;
            return (
              <li key={p.href}>
                <Link
                  href={p.href}
                  aria-current={on ? "page" : undefined}
                  className={cx(
                    "relative isolate flex items-center gap-2 rounded-full font-medium tracking-[-0.01em] whitespace-nowrap transition-colors duration-200",
                    layout === "bar" ? "h-12 px-[22px] text-[15px]" : "h-10 px-[18px] text-[14px]",
                    on ? "text-on-primary" : "text-ink hover:bg-tile-hi",
                    !on && "bg-tile",
                  )}
                >
                  {on ? <motion.span layoutId="tab-pill" transition={spring} className="absolute inset-0 -z-10 rounded-full bg-primary" /> : null}
                  {p.label}
                  {count > 0 ? (
                    <span
                      className={cx(
                        "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[12px] leading-none font-medium tabular-nums",
                        on ? "bg-on-primary text-primary" : "bg-pink text-on-pastel",
                      )}
                    >
                      {count}
                      <span className="sr-only"> waiting</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </LayoutGroup>
    </nav>
  );
}

/** Jump to any place: a small menu with type-ahead. */
function SearchMenu() {
  const router = useRouter();
  const advanced = useAdvanced();
  const items = ALL_PLACES.filter((p) => !p.advanced || advanced).map((p) => ({ label: p.label, onSelect: () => router.push(p.href) }));
  return (
    <DropdownMenu
      align="end"
      title="Go to"
      width={220}
      items={items}
      trigger={({ triggerProps }) => (
        <button type="button" className="round-btn" aria-label="Go to a place" {...triggerProps}>
          <MagnifyingGlass size={20} />
        </button>
      )}
    />
  );
}

/** Approvals, with a dot while an ask waits for your signature. */
function BellButton() {
  const waiting = useVaultState().pending?.length ?? 0;
  return (
    <Link href="/approvals" className="round-btn" aria-label={waiting ? `Approvals, ${waiting} waiting` : "Approvals, none waiting"}>
      <Bell size={20} />
      {waiting ? <span aria-hidden="true" className="absolute top-[11px] right-[12px] size-2 rounded-full bg-refuse ring-2 ring-tile" /> : null}
    </Link>
  );
}
