"use client";

/** Event sent before revealing an element, so a list that hides it (Activity shows the latest few) can expand first. */
export const REVEAL_EVENT = "alter:reveal";

/**
 * Scroll to the element a link points at (`#decision-12`, `#card-<id>`, `#limits`), opening any
 * folded <details> around it, and flash it so the owner sees which one. Waits up to two seconds
 * for a list to render it; does nothing if it never appears.
 */
export function reveal(href: string): void {
  const id = href.replace(/^.*#/, "");
  if (!id) return;
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: id }));
  let tries = 0;
  const go = () => {
    const el = document.getElementById(id);
    if (!el) {
      if (++tries < 20) setTimeout(go, 100);
      return;
    }
    for (let p = el.parentElement; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
    if (el instanceof HTMLDetailsElement) el.open = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    history.replaceState(null, "", `#${id}`);
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
    el.classList.add("alter-flash");
    setTimeout(() => el.classList.remove("alter-flash"), 2200);
  };
  go();
}
