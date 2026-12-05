"use client";

import { ArrowUpRight, CheckCircle, Warning, X } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { txSerif } from "@/components/tx/fonts";
import "@/components/tx/tx.css";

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

/** Moves the toaster to the top of the top layer, so a toast shows above an open modal dialog. Set here, not in markup, so browsers without popovers still show it. */
function raise(el: HTMLElement | null) {
  if (!el || typeof el.showPopover !== "function") return;
  try {
    if (!el.hasAttribute("popover")) el.setAttribute("popover", "manual");
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
  } catch {}
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const toaster = useRef<HTMLDivElement>(null);

  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = next.current++;
    setItems((all) => [...all.slice(-2), { ...t, id }]);
  }, []);

  useLayoutEffect(() => {
    if (items.length) raise(toaster.current);
  }, [items]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    // Dev-only hook so reviewers and Playwright can see a toast without a chain action.
    (window as unknown as { __alterToast?: typeof push }).__alterToast = push;
  }, [push]);

  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      <div className={txSerif.variable} style={{ display: "contents" }}>
        {children}
      </div>
      <div ref={toaster} aria-live="polite" aria-relevant="additions" className="tx-toaster">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <Toast key={t.id} item={t} onDone={() => dismiss(t.id)} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

/** A timeout that pauses while hovered and resumes with the time it had left. */
function usePausableTimeout(ms: number, paused: boolean, fire: () => void) {
  const left = useRef(ms);
  const fireRef = useRef(fire);
  useEffect(() => {
    fireRef.current = fire;
  });
  useEffect(() => {
    if (!ms || paused) return;
    const started = Date.now();
    const t = setTimeout(() => fireRef.current(), left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(0, left.current - (Date.now() - started));
    };
  }, [ms, paused]);
}

function Toast({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const reduce = useReducedMotion();
  const [hover, setHover] = useState(false);
  const duration = item.duration ?? 5000;
  usePausableTimeout(duration, hover, onDone);
  const error = item.tone === "error";

  return (
    <motion.div
      layout={reduce ? false : "position"}
      role={error ? "alert" : "status"}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.18, ease: "easeOut" } }}
      exit={{ opacity: 0, scale: reduce ? 1 : 0.98, transition: { duration: 0.15, ease: "easeOut" } }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className="tx-toast"
      style={{ "--tx-toast-ms": `${duration}ms` } as CSSProperties}
    >
      {error ? (
        <Warning weight="fill" className="tx-toast__icon tx-toast__icon--err" aria-hidden="true" />
      ) : (
        <CheckCircle weight="fill" className="tx-toast__icon tx-toast__icon--ok" aria-hidden="true" />
      )}
      <p className="tx-toast__text">{item.title}</p>
      {item.view ? (
        <a href={item.view.href} target="_blank" rel="noreferrer" className="tx-toast__view">
          {item.view.label ?? "View"}
          <ArrowUpRight weight="bold" className="ml-1 size-3.5" aria-hidden="true" />
        </a>
      ) : null}
      <button type="button" className="tx-toast__close" onClick={onDone} aria-label="Dismiss">
        <X weight="bold" aria-hidden="true" />
      </button>
      {duration ? <span className="tx-toast__timer" aria-hidden="true" /> : null}
    </motion.div>
  );
}
