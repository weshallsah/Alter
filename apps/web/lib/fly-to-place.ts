/** The visible rail link for a place: the desktop rail or the phone bar, whichever is on screen. */
function railLink(href: string): HTMLElement | null {
  const links = [...document.querySelectorAll<HTMLElement>(`nav a[href="${href}"]`)];
  return links.find((el) => el.getClientRects().length > 0 && getComputedStyle(el.closest("nav")!).display !== "none") ?? null;
}

/**
 * A resolved item travels to where it will live: a ghost of it shrinks into the place's rail
 * drawing, which answers with a small nudge. Skipped under reduced motion.
 */
export function flyToPlace(from: HTMLElement, href: string, label: string): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const target = railLink(href);
  if (!target) return;
  const r = from.getBoundingClientRect();
  const t = target.getBoundingClientRect();

  const ghost = document.createElement("div");
  ghost.textContent = label;
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "18px",
    background: "var(--tray)",
    boxShadow: "var(--lift)",
    color: "var(--ink)",
    font: "500 17px var(--font-inter-tight), system-ui, sans-serif",
    letterSpacing: "-0.01em",
    zIndex: "70",
    pointerEvents: "none",
  });
  document.body.append(ghost);

  const dx = t.left + t.width / 2 - (r.left + r.width / 2);
  const dy = t.top + t.height / 2 - (r.top + r.height / 2);
  const end = Math.max(0.08, Math.min(t.width / r.width, 0.3));
  const flight = ghost.animate(
    [
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: "translate(0, 0) scale(0.94)", opacity: 1, offset: 0.18 },
      { transform: `translate(${dx}px, ${dy}px) scale(${end})`, opacity: 0.15 },
    ],
    { duration: 720, easing: "cubic-bezier(0.645, 0.045, 0.355, 1)", fill: "forwards" },
  );
  flight.finished
    .then(() => {
      target.animate([{ transform: "scale(1)" }, { transform: "scale(1.07)" }, { transform: "scale(1)" }], { duration: 320, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
    })
    .catch(() => {})
    .finally(() => ghost.remove());
}
