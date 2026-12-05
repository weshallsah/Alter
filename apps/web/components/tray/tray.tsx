"use client";

import { useWallet } from "@/lib/wallet";
import { AnimatePresence, motion, MotionConfig, type Variants } from "motion/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "@/lib/cx";
import { exitFast, traySpring } from "@/lib/motion";
import { CloseBackIcon } from "./morph-icon";
import { TextMorph } from "./text-morph";
import type { TrayHandle } from "./use-tray";

export interface TrayStep {
  /** Stable per step; the step's content swaps when it changes. */
  key: string;
  title: string;
  content: ReactNode;
  primary?: { label: string; onClick?: () => void; disabled?: boolean };
}

interface TrayProps {
  tray: TrayHandle;
  steps: TrayStep[];
  step: number;
  /** Called by the ← icon on later steps. */
  onBack?: () => void;
  /** One line of plain words; its space is always reserved so nothing shifts. */
  error?: string | null;
  /** Can't be closed or stepped back; also on by itself while the wallet is signing. */
  locked?: boolean;
}

const surfaceId = (id: string) => `tray-surface-${id}`;

/** The content waits for ~60% of the surface's travel, so it never hangs outside the growing surface. */
export const CONTENT_DELAY_S = 0.18;

/** The resting background of a trigger's surface ("bg-accent group-hover:bg-accent-hi" -> "bg-accent"); null when it has none. */
export function bloomClass(surfaceClassName: string | null | undefined): string | null {
  const bg = surfaceClassName?.split(/\s+/).find((c) => c.startsWith("bg-") && !c.includes(":"));
  return bg && bg !== "bg-transparent" && bg !== "bg-tray" ? bg : null;
}

/**
 * The button a tray grows out of. Its background is the tray's surface: on open it travels
 * from the button to the tray, and back on close.
 */
export function TrayTrigger({
  tray,
  radius = 15,
  surfaceClassName = "bg-accent group-hover:bg-accent-hi",
  className,
  children,
  ...rest
}: {
  tray: TrayHandle;
  /** The trigger's corner radius in px (half its height for a pill). */
  radius?: number;
  surfaceClassName?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type">) {
  const surfaceRef = tray.surfaceRef;
  useLayoutEffect(() => {
    surfaceRef.current = surfaceClassName;
  }, [surfaceRef, surfaceClassName]);
  return (
    <button
      {...rest}
      ref={tray.triggerRef}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={tray.open}
      onClick={tray.show}
      className={cx("group relative isolate !bg-transparent", className)}
    >
      {!tray.open ? (
        <motion.span
          layoutId={surfaceId(tray.id)}
          transition={traySpring}
          className={cx("absolute inset-0 -z-10 overflow-hidden transition-colors duration-200", surfaceClassName)}
          style={{ borderRadius: radius }}
        >
          {tray.opened ? (
            <motion.span className="absolute inset-0 bg-tray" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.3, ease: "easeOut" }} />
          ) : null}
        </motion.span>
      ) : null}
      <motion.span
        className="relative"
        initial={false}
        animate={{ opacity: tray.open ? 0 : 1 }}
        transition={tray.open ? { duration: 0.08 } : { duration: 0.2, delay: 0.2 }}
      >
        {children}
      </motion.span>
    </button>
  );
}

/** After this long without an answer the wallet is likely stuck, so the tray lets go. */
export const WALLET_PATIENCE_MS = 90_000;
const STALLED = "Your wallet hasn't answered. Check it, or cancel.";

function useStalled(active: boolean, ms: number): boolean {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (!active) return;
    const t = setTimeout(() => setStalled(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return active && stalled;
}

export function Tray({ tray, steps, step, onBack, error, locked }: TrayProps) {
  const wallet = useWallet();
  const signing = wallet.status === "signing";
  const stalled = useStalled(signing && tray.open, WALLET_PATIENCE_MS);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Hand focus back to whatever opened the tray.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !tray.open) tray.triggerRef.current?.focus({ preventScroll: true });
    wasOpen.current = tray.open;
  }, [tray.open, tray.triggerRef]);

  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>{tray.open ? <TrayPanel
          key="tray"
          tray={tray}
          steps={steps}
          step={step}
          onBack={onBack}
          error={error}
          locked={locked || (signing && !stalled)}
          stalled={stalled ? wallet.cancelSigning : undefined}
        /> : null}</AnimatePresence>,
    document.body,
  );
}

const stepVariants: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 40, filter: "blur(2px)" }),
  center: { opacity: 1, x: 0, filter: "blur(0px)" },
  exit: (dir: number) => ({ opacity: 0, x: dir * -40, filter: "blur(2px)", transition: { duration: 0.18, ease: "easeOut" } }),
};

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function TrayPanel({ tray, steps, step, onBack, error, locked, stalled }: TrayProps & { stalled?: () => void }) {
  const titleId = useId();
  // Read once on open: the trigger's colour at the moment it was pressed.
  const [bloom] = useState(() => bloomClass(tray.surfaceRef.current));
  const dialogRef = useRef<HTMLDivElement>(null);
  const current = steps[Math.min(step, steps.length - 1)];
  const back = step > 0;

  const nav = useRef({ step, dir: 1 });
  if (nav.current.step !== step) nav.current = { step, dir: step > nav.current.step ? 1 : -1 };
  const dir = nav.current.dir;

  const [bodyRef, bodyHeight] = useMeasuredHeight<HTMLDivElement>();

  const close = tray.close;
  useEffect(() => {
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      root.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!locked) close();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close, locked]);

  // When a step swap removes the focused control, keep focus inside the tray.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const d = dialogRef.current;
      if (d && !d.contains(document.activeElement)) d.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [step]);

  function trapTab(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (!items.length) return e.preventDefault();
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <MotionConfig transition={traySpring}>
      <div className="fixed inset-0 z-50 flex items-end justify-center p-2 pb-[max(8px,env(safe-area-inset-bottom))] md:items-center md:p-6">
        <motion.div
          className="absolute inset-0 bg-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.25, ease: "easeOut" } }}
          exit={{ opacity: 0, transition: { duration: 0.2, ease: "easeOut" } }}
          onClick={locked ? undefined : tray.close}
          aria-hidden="true"
        />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={trapTab}
          className="relative w-full max-w-[420px] outline-none md:max-w-[400px]"
        >
          <motion.div
            layoutId={surfaceId(tray.id)}
            className="absolute inset-0 overflow-hidden bg-tray shadow-lift"
            style={{ borderRadius: 26 }}
          >
            {bloom ? (
              <motion.span
                data-testid="tray-bloom"
                className={cx("absolute inset-0", bloom)}
                initial={{ opacity: 1 }}
                animate={{ opacity: 0, transition: { duration: 0.28, ease: "easeOut" } }}
                exit={{ opacity: 1, transition: { duration: 0.24, ease: "easeOut" } }}
              />
            ) : null}
          </motion.div>

          <motion.div
            className="relative"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1, transition: { ...traySpring, delay: CONTENT_DELAY_S } }}
            exit={{ opacity: 0, scale: 0.98, transition: exitFast }}
          >
            <div className="flex items-center justify-between gap-4 px-6 pt-5">
              <h2 id={titleId} className="relative min-w-0 flex-1 text-[17px] leading-[30px] font-medium tracking-[-0.015em] text-ink">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={current.title}
                    className="block truncate"
                    initial={{ opacity: 0, filter: "blur(2px)" }}
                    animate={{ opacity: 1, filter: "blur(0px)" }}
                    exit={{ opacity: 0, filter: "blur(2px)", transition: { duration: 0.12 } }}
                  >
                    {current.title}
                  </motion.span>
                </AnimatePresence>
              </h2>
              <button
                type="button"
                className={cx("icon-btn transition-opacity duration-200", locked && "pointer-events-none opacity-0")}
                onClick={back ? onBack : tray.close}
                aria-label={back ? "Back" : "Close"}
                aria-hidden={locked || undefined}
                tabIndex={locked ? -1 : undefined}
              >
                <CloseBackIcon back={back} />
              </button>
            </div>

            <motion.div className="relative overflow-hidden" initial={false} animate={{ height: bodyHeight || "auto" }}>
              {/* pb-1 leaves room for a focused field's outline below the clip. */}
              <div ref={bodyRef} className="relative px-6 pt-5 pb-1">
                <AnimatePresence mode="popLayout" initial={false} custom={dir}>
                  <motion.div key={current.key} custom={dir} variants={stepVariants} initial="enter" animate="center" exit="exit">
                    {current.content}
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.div>

            <div className="px-6 pb-6">
              <div className="flex min-h-[38px] items-center justify-between gap-3">
                <p aria-live="polite" className={cx("text-[13px] leading-[1.35]", stalled ? "text-sub" : "text-refuse")}>
                  {stalled ? STALLED : (error ?? "")}
                </p>
                {stalled ? (
                  <button type="button" className="more flex-none rounded text-[13px]" onClick={stalled}>
                    Cancel
                  </button>
                ) : null}
              </div>
              {current.primary ? (
                <button
                  type="button"
                  className="btn btn-fill btn-lg transition-opacity disabled:opacity-60"
                  onClick={current.primary.onClick}
                  disabled={current.primary.disabled}
                >
                  <TextMorph>{current.primary.label}</TextMorph>
                </button>
              ) : null}
            </div>
          </motion.div>
        </div>
      </div>
    </MotionConfig>
  );
}

function useMeasuredHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setHeight(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, height] as const;
}
