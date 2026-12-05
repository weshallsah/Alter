"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { Illustration, type IllustrationName } from "@/components/illustration";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useStalled, WALLET_PATIENCE_MS } from "@/components/tx/stall";
import { cx } from "@/lib/cx";
import { useWallet } from "@/lib/wallet";
import type { TrayHandle } from "./use-tray";
import "@/components/tx/tx.css";

export { WALLET_PATIENCE_MS };

export interface TrayStep {
  /** Stable per step; the step's content swaps when it changes. */
  key: string;
  title: string;
  content: ReactNode;
  /** Centred above the title (review steps); state steps draw their own. */
  illustration?: IllustrationName;
  primary?: {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    /** Work is running: the label shimmers, the icon turns into a spinner and clicks are ignored. */
    loading?: boolean;
    icon?: ReactNode;
    /** Black pill with a red label, for things that can't be undone. */
    danger?: boolean;
  };
  /** A grey pill under the primary one (Cancel, Decline). */
  secondary?: { label: string; onClick: () => void };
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
  /** Asks to confirm something that can't be undone: an alertdialog the backdrop can't close. */
  alert?: boolean;
}

const STALLED = "Your wallet hasn't answered. Check it, or cancel.";

/** The button that opens a tray. A plain pill: the tray fades in from it, nothing morphs. */
export function TrayTrigger({
  tray,
  radius,
  surfaceClassName = "bg-primary hover:bg-primary-hi",
  className,
  style,
  children,
  ...rest
}: {
  tray: TrayHandle;
  /** The trigger's corner radius in px. */
  radius?: number;
  /** The trigger's background classes; `group-hover:` reads as `hover:`. */
  surfaceClassName?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type">) {
  const surface = surfaceClassName.replace(/group-hover:/g, "hover:");
  return (
    <button
      {...rest}
      ref={tray.triggerRef}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={tray.open}
      onClick={tray.show}
      className={cx("transition-colors duration-150", surface, className)}
      style={radius !== undefined ? { borderRadius: radius, ...style } : style}
    >
      {children}
    </button>
  );
}

/** Where the trigger sits relative to the window's centre, so the modal grows from it. */
function originFrom(trigger: HTMLElement | null): CSSProperties | undefined {
  if (!trigger || typeof window === "undefined") return undefined;
  const r = trigger.getBoundingClientRect();
  const dx = Math.round(r.left + r.width / 2 - window.innerWidth / 2);
  const dy = Math.round(r.top + r.height / 2 - window.innerHeight / 2);
  return { "--ui-dlg-origin": `calc(50% + ${dx}px) calc(50% + ${dy}px)` } as CSSProperties;
}

export function Tray({ tray, steps, step, onBack, error, locked, alert }: TrayProps) {
  const wallet = useWallet();
  const signing = wallet.status === "signing";
  const stalled = useStalled(signing && tray.open, WALLET_PATIENCE_MS);
  const isLocked = Boolean(locked || (signing && !stalled));
  const current = steps[Math.min(step, steps.length - 1)]!;
  const back = step > 0 && onBack;

  const [origin, setOrigin] = useState<CSSProperties | undefined>(undefined);
  const [wasOpen, setWasOpen] = useState(false);
  if (wasOpen !== tray.open) {
    setWasOpen(tray.open);
    if (tray.open) setOrigin(originFrom(tray.triggerRef.current));
  }

  // Hand focus back to whatever opened the tray (Safari never focuses a clicked button).
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current && !tray.open) tray.triggerRef.current?.focus({ preventScroll: true });
    opened.current = tray.open;
  }, [tray.open, tray.triggerRef]);

  const [bodyRef, bodyHeight] = useMeasuredHeight<HTMLDivElement>();
  const p = current.primary;
  // On open the primary action takes the focus (not "Details"); a step with a field focuses the field.
  const primaryRef = useRef<HTMLButtonElement>(null);
  const initialFocus = useRef({
    get current(): HTMLElement | null {
      if (bodyRef.current?.querySelector("input, textarea, select")) return null;
      // Something that can't be undone keeps the default: the focus never starts on the red confirm.
      if (primaryRef.current?.dataset.danger) return null;
      return primaryRef.current;
    },
  }).current;

  return (
    <Dialog
      open={tray.open}
      onOpenChange={(next) => {
        if (!next && !isLocked) tray.close();
      }}
      title={current.title}
      size="sm"
      locked={isLocked}
      onBack={back ? onBack : undefined}
      closeOnBackdrop={!isLocked && !alert}
      role={alert ? "alertdialog" : undefined}
      style={origin}
      initialFocus={initialFocus}
      media={current.illustration ? <Illustration key={current.illustration} name={current.illustration} size={120} eager /> : undefined}
      footer={
        <>
          <div className="flex min-h-[20px] items-center justify-between gap-3">
            <p aria-live="polite" className={cx("text-[13px] leading-[1.35]", stalled ? "text-[var(--tx-sub)]" : "text-[var(--tx-refuse)]")}>
              {stalled ? STALLED : (error ?? "")}
            </p>
            {stalled ? (
              <button type="button" className="tx-link flex-none !text-[13px]" onClick={wallet.cancelSigning}>
                Cancel
              </button>
            ) : null}
          </div>
          {p ? (
            <Button
              ref={primaryRef}
              data-danger={p.danger ? "" : undefined}
              variant={p.danger ? "destructive" : "primary"}
              size="lg"
              className="w-full"
              loading={p.loading}
              disabled={p.disabled && !p.loading}
              icon={p.icon}
              onClick={p.onClick}
            >
              {p.label}
            </Button>
          ) : null}
          {current.secondary ? (
            <Button variant="secondary" size="lg" className="w-full" onClick={current.secondary.onClick} disabled={isLocked}>
              {current.secondary.label}
            </Button>
          ) : null}
        </>
      }
    >
      <motion.div className="relative" initial={false} animate={{ height: bodyHeight || "auto" }} transition={{ duration: 0.18, ease: "easeOut" }}>
        {/* pb-1 leaves room for a focused field's outline. */}
        <div ref={bodyRef} className="relative pb-1">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={current.key}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.18, ease: "easeOut" } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeOut" } }}
            >
              {current.content}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </Dialog>
  );
}

function useMeasuredHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setHeight(entry!.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  });
  return [ref, height] as const;
}
