"use client";

import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { exitFast, spring } from "@/lib/motion";

export interface ToastInput {
  title: string;
  /** Usually the HashScan link for the transaction the toast reports. */
  view?: { href: string; label?: string };
  tone?: "neutral" | "error";
  /** ms; 0 keeps it until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<((t: ToastInput) => void) | null>(null);

export function useToast() {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast needs <ToastProvider>");
  return push;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = next.current++;
    setItems((all) => [...all.slice(-2), { ...t, id }]);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    // Dev-only hook so reviewers and Playwright can see a toast without a chain action.
    (window as unknown as { __alterToast?: typeof push }).__alterToast = push;
  }, [push]);

  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-3 md:bottom-8"
      >
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <Toast key={t.id} item={t} onDone={() => dismiss(t.id)} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const [hover, setHover] = useState(false);
  const duration = item.duration ?? 5000;
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    if (!duration || hover) return;
    const t = setTimeout(() => done.current(), duration);
    return () => clearTimeout(t);
  }, [duration, hover]);

  return (
    <motion.div
      layout
      role={item.tone === "error" ? "alert" : "status"}
      initial={{ opacity: 0, y: 10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: spring }}
      exit={{ opacity: 0, scale: 0.96, transition: exitFast }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className="pointer-events-auto flex max-w-[440px] items-center gap-4 bg-tray py-3 pr-3 pl-[18px] shadow-lift"
      style={{ borderRadius: 16 }}
    >
      <p className={item.tone === "error" ? "text-[15px] leading-[1.35] text-refuse" : "text-[15px] leading-[1.35] text-ink"}>{item.title}</p>
      <div className="flex flex-none items-center gap-1">
        {item.view ? (
          <a href={item.view.href} target="_blank" rel="noreferrer" className="more rounded px-1.5 text-[15px]">
            {item.view.label ?? "View"} <span aria-hidden="true">›</span>
          </a>
        ) : null}
        <button type="button" className="icon-btn !bg-transparent hover:!bg-chip" onClick={onDone} aria-label="Dismiss">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="!size-3 text-grey">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </motion.div>
  );
}
