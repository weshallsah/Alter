"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { Switch } from "@/components/switch";
import { ThemeButton } from "@/components/theme-button";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { useWallet } from "@/lib/wallet";

/** Signed in, the account chip holds everything; signed out, theme and Connect stay out with Advanced tucked in a small menu. */
export function HeaderControls() {
  const wallet = useWallet();
  const signedIn = wallet.checked && wallet.me !== null;
  return (
    <div className="relative ml-auto flex items-center gap-3">
      {signedIn ? null : (
        <>
          <MoreMenu />
          <ThemeButton />
        </>
      )}
      <ConnectTray />
    </div>
  );
}

function MoreMenu() {
  const [open, setOpen] = useState(false);
  const advanced = useAdvanced();
  const reduce = useReducedMotion();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      root.current?.querySelector<HTMLElement>("[data-more-trigger]")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div ref={root}>
      <button
        type="button"
        data-more-trigger
        className="icon-btn"
        aria-label="More"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5.5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="18.5" cy="12" r="1.9" />
        </svg>
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            id={id}
            key="menu"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1, transition: { duration: 0.18, ease: [0.19, 1, 0.22, 1] } }}
            exit={{ opacity: 0, scale: reduce ? 1 : 0.98, transition: { duration: 0.12, ease: "easeOut" } }}
            style={{ transformOrigin: "top right" }}
            className="absolute top-[calc(100%+8px)] right-0 z-10 w-[240px] rounded-[18px] bg-tray p-1.5 shadow-lift"
          >
            <label className="flex h-11 cursor-pointer items-center justify-between gap-4 rounded-[12px] px-3 text-[15px] tracking-[-0.01em] text-ink">
              Advanced
              <Switch checked={advanced} onChange={setAdvanced} label="Advanced" />
            </label>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
