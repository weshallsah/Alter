/** The style guide's pastels: cyan, pink, purple, lime. */
export const CONFETTI_COLORS = ["#22C9F2", "#F6B8EA", "#B58CFF", "#E5FF3A"];

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** One soft burst. Draws on `canvas` when given (inside a modal's top layer), else on a page-wide canvas. None under reduced motion. */
export async function fireConfetti(canvas?: HTMLCanvasElement | null): Promise<void> {
  if (reduced()) return;
  // No 2D canvas (jsdom, locked-down browsers): nothing to draw on.
  const probe = canvas ?? document.createElement("canvas");
  try {
    if (!probe.getContext("2d")) return;
  } catch {
    return;
  }
  const { default: confetti } = await import("canvas-confetti");
  const shoot = canvas ? confetti.create(canvas, { resize: true, disableForReducedMotion: true }) : confetti;
  const base = { colors: CONFETTI_COLORS, disableForReducedMotion: true, ticks: 220, gravity: 0.9, scalar: 0.9, zIndex: 1200 };
  void shoot({ ...base, particleCount: 70, spread: 70, startVelocity: 38, origin: { x: 0.5, y: 0.45 } });
  void shoot({ ...base, particleCount: 40, spread: 110, startVelocity: 28, origin: { x: 0.5, y: 0.5 } });
}
