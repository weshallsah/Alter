"use client";

import { ArrowLeft, X } from "@phosphor-icons/react";
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

/*
 * Dialog – a single self-contained file.
 * A modal window on a dimmed backdrop: a white card with a title, a quiet line, any content and a close ×, its actions
 * on the gray tray below.
 * It is a native <dialog> opened with showModal(), so it sits in the top layer, the page behind it is inert and the
 * browser keeps the focus inside. Escape and a press on the backdrop close it, the focus goes to the first control
 * (or one you pick) and back to what opened it, and the page under it stops scrolling. Long content scrolls inside
 * while the title and the actions stay put. On phones it becomes a sheet from the bottom.
 * AlertDialog, exported from the same file, asks to confirm one thing: no backdrop close, the focus on the safe
 * action, a red confirm button for things that can't be undone.
 * The styles are injected below, so no extra files are needed.
 * Alter: restyled to style guide v2 (flat surface, black pills, Phosphor icons, fade plus 0.98 scale in 180ms),
 * with drag-to-dismiss on the phone sheet, and `locked` / `onBack` for multi-step trays.
 */

type TriggerProps = {
  onClick?: (e: ReactMouseEvent<HTMLElement>) => void;
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
};

type Shared = Omit<ComponentPropsWithoutRef<"dialog">, "title" | "open" | "children" | "onCancel" | "onClose"> & {
  /** Shows it – pass it with onOpenChange to control it, or leave it out and use trigger */
  open?: boolean;
  /** Open from the start when it isn't controlled */
  defaultOpen?: boolean;
  /** Called with false on Escape, a backdrop press, the × or an action – and with true from the trigger */
  onOpenChange?: (open: boolean) => void;
  /** A button that opens it – it gets the click, aria-haspopup and aria-expanded, and the focus back on close */
  trigger?: ReactElement<TriggerProps>;
  /** The heading – it also names the dialog */
  title: ReactNode;
  /** A quiet line under the title – read out with it */
  description?: ReactNode;
  /** sm: 400px · md: 480px · lg: 720px – never wider than the window */
  size?: "sm" | "md" | "lg";
  /** Any width instead of a size, e.g. 560 or "40rem" */
  width?: number | string;
  /** The control that gets the focus on open – by default the first one in the content, then in the footer */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Stays inside its nearest positioned parent (an app frame, a preview) instead of covering the window */
  contained?: boolean;
  /** An illustration centred above the title; the heading centres with it */
  media?: ReactNode;
};

export type DialogProps = Shared & {
  /** The content – it scrolls when it is taller than the window */
  children?: ReactNode;
  /** The actions, aligned to the end – they stay in view while the content scrolls */
  footer?: ReactNode;
  /** A press on the backdrop closes it */
  closeOnBackdrop?: boolean;
  /** Shows the close × in the corner */
  closeButton?: boolean;
  /** The ×'s accessible name and tooltip */
  closeLabel?: string;
  /** Can't be dismissed (a wallet is signing): Escape, the backdrop and a drag do nothing, the × hides in place */
  locked?: boolean;
  /** Shows ← in the corner instead of ×, for later steps of a flow */
  onBack?: () => void;
  /** Small buttons in the header, before the × */
  actions?: ReactNode;
};

export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  size = "md",
  width,
  initialFocus,
  contained,
  children,
  footer,
  closeOnBackdrop = true,
  closeButton = true,
  closeLabel = "Close",
  locked,
  onBack,
  actions,
  ...rest
}: DialogProps) {
  const [isOpen, setOpen, opener] = useOpenState(open, defaultOpen, onOpenChange);
  return (
    <>
      {withTrigger(trigger, isOpen, setOpen, opener)}
      <Layer
        {...rest}
        open={isOpen}
        onDismiss={() => setOpen(false)}
        title={title}
        description={description}
        size={size}
        width={width}
        initialFocus={initialFocus}
        contained={contained}
        closeOnBackdrop={closeOnBackdrop}
        busy={locked}
        opener={opener}
        close={
          closeButton ? (onBack ? { label: "Back", onClick: onBack, back: true, hidden: locked } : { label: closeLabel, onClick: () => setOpen(false), hidden: locked }) : undefined
        }
        footer={footer}
        actions={actions}
      >
        {children}
      </Layer>
    </>
  );
}

export type AlertDialogProps = Shared & {
  /** More than the description – a list of what goes, a checkbox */
  children?: ReactNode;
  /** The confirm button's label – say what happens, e.g. "Delete agent" */
  confirmLabel?: ReactNode;
  /** The safe button's label – it gets the focus */
  cancelLabel?: ReactNode;
  /** Confirmed – return a promise to keep it open with a busy button until it settles (it stays open if it fails) */
  onConfirm?: () => void | Promise<unknown>;
  /** Cancelled – by the button, Escape or the trigger again */
  onCancel?: () => void;
  /** A red confirm button – for things that can't be undone */
  danger?: boolean;
};

export function AlertDialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  size = "sm",
  width,
  initialFocus,
  contained,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  danger,
  ...rest
}: AlertDialogProps) {
  const [isOpen, setOpen, opener] = useOpenState(open, defaultOpen, onOpenChange);
  const [busy, setBusy] = useState(false);
  const safe = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    if (busy) return;
    onCancel?.();
    setOpen(false);
  };
  const confirm = async () => {
    if (busy) return;
    const result = onConfirm?.();
    if (!result || typeof (result as Promise<unknown>).then !== "function") return setOpen(false);
    setBusy(true);
    try {
      await result;
      setOpen(false);
    } catch {
      // Stays open, so it can be tried again
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {withTrigger(trigger, isOpen, setOpen, opener)}
      <Layer
        {...rest}
        alert
        open={isOpen}
        onDismiss={cancel}
        title={title}
        description={description}
        size={size}
        width={width}
        initialFocus={initialFocus ?? safe}
        contained={contained}
        closeOnBackdrop={false}
        busy={busy}
        opener={opener}
        footer={
          <>
            <button ref={safe} type="button" className="ui-dlg__btn" disabled={busy} onClick={cancel}>
              {cancelLabel}
            </button>
            <button
              type="button"
              className="ui-dlg__btn"
              data-tone={danger ? "danger" : "primary"}
              data-busy={busy || undefined}
              aria-disabled={busy || undefined}
              onClick={confirm}
            >
              <span className="ui-dlg__btn-label">{confirmLabel}</span>
              {busy && <span className="ui-dlg__spin" aria-hidden="true" />}
            </button>
          </>
        }
      >
        {children}
      </Layer>
    </>
  );
}

/* ---------- The layer both build on ---------- */

type LayerProps = Omit<Shared, "defaultOpen" | "onOpenChange" | "trigger"> & {
  open: boolean;
  onDismiss: () => void;
  closeOnBackdrop: boolean;
  opener: RefObject<HTMLElement | null>;
  alert?: boolean;
  busy?: boolean;
  close?: { label: string; onClick: () => void; back?: boolean; hidden?: boolean };
  footer?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
};

/** Fired on window with detail true/false when a wallet's own modal opens or closes. */
export const WALLET_MODAL_EVENT = "alter:wallet-modal";
/** How long the way out takes – the backdrop and the card fade */
const EXIT_MS = 180;
/** A sheet dragged down this far, or flicked, closes */
const DRAG_CLOSE_PX = 110;
const DRAG_CLOSE_VELOCITY = 0.5;

function Layer({
  open,
  onDismiss,
  title,
  description,
  size = "md",
  width,
  initialFocus,
  contained,
  closeOnBackdrop,
  opener,
  alert,
  busy,
  close,
  footer,
  actions,
  children,
  className,
  style,
  media,
  ...rest
}: LayerProps) {
  const uid = useId();
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;
  const layer = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const blocked = useRef(busy);
  blocked.current = busy;
  // Contained and open from the first render (a demo, a restored view) leaves the focus where it is
  const firstOpen = useRef(open);

  // Shown while open and through the way out; a new open during the way out picks it up again
  const [shown, setShown] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open) {
      setShown(true);
      setLeaving(false);
    } else if (shown) setLeaving(true);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(
      () => {
        setShown(false);
        setLeaving(false);
      },
      reduced() ? 0 : EXIT_MS,
    );
    return () => window.clearTimeout(t);
  }, [leaving]);

  // Open: into the top layer (or in place when contained), the page locked, the focus inside; closed: all undone
  useLayoutEffect(() => {
    const el = layer.current;
    if (!shown || !el) return;
    const back = opener.current ?? (document.activeElement as HTMLElement | null);
    opener.current = null;
    const modal = !contained;
    if (!el.open) {
      if (modal) el.showModal();
      else el.show();
    }
    if (modal) lockScroll();
    if (modal || !firstOpen.current) {
      const target =
        initialFocus?.current ??
        el.querySelector<HTMLElement>("[data-autofocus]") ??
        firstControl(el.querySelector(".ui-dlg__body")) ??
        firstControl(el.querySelector(".ui-dlg__foot")) ??
        firstControl(el) ??
        panel.current;
      target?.focus({ preventScroll: true });
    }
    firstOpen.current = false;

    // Escape: the native cancel when modal, a key listener when contained
    const cancel = (e: Event) => {
      e.preventDefault();
      if (!blocked.current) dismiss.current();
    };
    // Closed by the browser itself (a second Escape) – tell the owner; while busy it opens again
    const closed = () => {
      // A close from an earlier run of this effect (React re-runs it, e.g. in Strict Mode) lands while it's open again
      if (el.open || yielded) return;
      if (!blocked.current) return dismiss.current();
      if (modal) el.showModal();
      else el.show();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Keeps a page's own Escape (closing a detail view) from firing as well
        e.stopPropagation();
        if (!modal && !e.defaultPrevented) cancel(e);
      }
      if (e.key === "Tab" && !modal) trapTab(e, el);
    };
    // WalletConnect's own picker lives outside this dialog; step out of the top layer while it is open
    let yielded = false;
    const thirdParty = (e: Event) => {
      const open = (e as CustomEvent<boolean>).detail;
      if (open && el.open && modal) {
        yielded = true;
        el.close();
      } else if (!open && yielded) {
        yielded = false;
        if (!el.open) el.showModal();
      }
    };
    el.addEventListener("cancel", cancel);
    el.addEventListener("close", closed);
    el.addEventListener("keydown", key);
    window.addEventListener(WALLET_MODAL_EVENT, thirdParty);
    return () => {
      window.removeEventListener(WALLET_MODAL_EVENT, thirdParty);
      el.removeEventListener("cancel", cancel);
      el.removeEventListener("close", closed);
      el.removeEventListener("keydown", key);
      const inside = el.contains(document.activeElement);
      if (el.open) el.close();
      if (modal) unlockScroll();
      const at = document.activeElement;
      if (back?.isConnected && (inside || !at || at === document.body)) back.focus({ preventScroll: true });
    };
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  // A press that starts and ends on the backdrop closes it; when it can't, the card gives a small nudge instead
  const downOnBackdrop = useRef(false);
  const onBackdrop = (e: ReactMouseEvent<HTMLDialogElement>) => {
    const hit = downOnBackdrop.current && e.target === e.currentTarget;
    downOnBackdrop.current = false;
    if (!hit || leaving) return;
    if (closeOnBackdrop && !busy) return dismiss.current();
    if (!reduced()) panel.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.012)" }, { transform: "scale(1)" }], { duration: 240, easing: "ease-out" });
  };

  // Phone sheet: drag the handle or the header down to dismiss; the sheet follows the finger 1:1
  const drag = useRef<{ id: number; y: number; t: number; dy: number; v: number } | null>(null);
  const isSheet = () => {
    const el = layer.current;
    return !!el && el.clientWidth <= 520;
  };
  const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !isSheet() || leaving) return;
    if ((e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    drag.current = { id: e.pointerId, y: e.clientY, t: e.timeStamp, dy: 0, v: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = panel.current;
    if (p) p.style.transition = "none";
  };
  const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const p = panel.current;
    if (!d || d.id !== e.pointerId || !p) return;
    const raw = e.clientY - d.y;
    // Up past rest, or any way while it can't close, resists like a rubber band
    const dy = raw < 0 || busy ? raw * 0.2 : raw;
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (dy - d.dy) / dt;
    d.dy = dy;
    d.t = e.timeStamp;
    p.style.transform = `translateY(${dy}px)`;
  };
  const onGrabUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const p = panel.current;
    if (!d || d.id !== e.pointerId || !p) return;
    drag.current = null;
    const close = !busy && (d.dy > DRAG_CLOSE_PX || (d.dy > 24 && d.v > DRAG_CLOSE_VELOCITY));
    p.style.transition = "transform 200ms cubic-bezier(0.23, 1, 0.32, 1)";
    if (close) {
      p.style.transform = "translateY(100%)";
      p.dataset.dragged = "";
      window.setTimeout(() => dismiss.current(), 160);
    } else p.style.transform = "";
  };

  if (!shown) return null;
  const panelStyle = width != null ? ({ "--ui-dlg-w": typeof width === "number" ? `${width}px` : width } as CSSProperties) : undefined;

  return (
    <dialog
      {...rest}
      ref={layer}
      className={["ui-dlg", className].filter(Boolean).join(" ")}
      style={style}
      role={alert ? "alertdialog" : rest.role}
      aria-modal={contained ? true : undefined}
      aria-labelledby={titleId}
      aria-describedby={shows(description) ? descId : rest["aria-describedby"]}
      aria-busy={busy || undefined}
      data-contained={contained || undefined}
      data-leaving={leaving || undefined}
      onPointerDown={(e) => (downOnBackdrop.current = e.target === e.currentTarget)}
      onClick={onBackdrop}
    >
      {/* React 19 hoists this into <head> once, no matter how many dialogs render */}
      <style href="ui-dialog" precedence="default">
        {css}
      </style>
      <div ref={panel} className="ui-dlg__panel" data-size={size} data-alert={alert || undefined} tabIndex={-1} style={panelStyle}>
        <div className="ui-dlg__card">
          <div className="ui-dlg__grab" onPointerDown={onGrabDown} onPointerMove={onGrabMove} onPointerUp={onGrabUp} onPointerCancel={onGrabUp}>
            <span className="ui-dlg__handle" aria-hidden="true" />
            <div className="ui-dlg__head" data-media={shows(media) || undefined}>
              <div className="ui-dlg__heading">
                {shows(media) && <div className="ui-dlg__media">{media}</div>}
                <h2 className="ui-dlg__title" id={titleId}>
                  {title}
                </h2>
                {shows(description) && (
                  <p className="ui-dlg__desc" id={descId}>
                    {description}
                  </p>
                )}
              </div>
              {shows(actions) && <div className="ui-dlg__actions">{actions}</div>}
              {close && (
                <button
                  type="button"
                  className="ui-dlg__close"
                  aria-label={close.label}
                  title={close.hidden ? undefined : close.label}
                  aria-hidden={close.hidden || undefined}
                  tabIndex={close.hidden ? -1 : undefined}
                  data-hidden={close.hidden || undefined}
                  onClick={close.onClick}
                >
                  {close.back ? <ArrowLeft weight="bold" aria-hidden="true" /> : <X weight="bold" aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>
          {shows(children) && <div className="ui-dlg__body">{children}</div>}
        </div>
        {shows(footer) && <div className="ui-dlg__foot">{footer}</div>}
      </div>
    </dialog>
  );
}

/* ---------- Helpers ---------- */

/** Controlled when open is passed, its own state otherwise; the third value remembers the trigger for the way back */
function useOpenState(open: boolean | undefined, defaultOpen: boolean | undefined, onOpenChange: ((open: boolean) => void) | undefined) {
  const [own, setOwn] = useState(defaultOpen ?? false);
  const opener = useRef<HTMLElement | null>(null);
  const controlled = open !== undefined;
  const value = controlled ? open : own;
  const set = (next: boolean) => {
    if (next === value) return;
    if (!controlled) setOwn(next);
    onOpenChange?.(next);
  };
  return [value, set, opener] as const;
}

/** The trigger with the click that opens it – it is remembered, so the focus comes back to it even in Safari */
function withTrigger(trigger: ReactElement<TriggerProps> | undefined, open: boolean, setOpen: (open: boolean) => void, opener: RefObject<HTMLElement | null>) {
  if (!isValidElement(trigger)) return null;
  return cloneElement(trigger, {
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    onClick: (e: ReactMouseEvent<HTMLElement>) => {
      trigger.props.onClick?.(e);
      if (e.defaultPrevented) return;
      opener.current = e.currentTarget;
      setOpen(true);
    },
  });
}

/** Text or an element – not true, false, null or an empty string */
const shows = (v: ReactNode) => v != null && typeof v !== "boolean" && v !== "";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const FOCUSABLE = "input, textarea, select, button, [href], [tabindex], [contenteditable='true']";

/** The controls inside that are shown and reachable by Tab */
const controls = (root: Element | null) =>
  root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0) : [];
const firstControl = (root: Element | null) => controls(root)[0] ?? null;

/** Contained: Tab and Shift+Tab go round inside, like the browser does for a modal */
function trapTab(e: KeyboardEvent, root: HTMLElement) {
  const list = controls(root);
  if (!list.length) return e.preventDefault();
  const first = list[0];
  const last = list[list.length - 1];
  const at = document.activeElement;
  const outside = !at || !list.includes(at as HTMLElement);
  if (e.shiftKey && (at === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (at === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}

/** The page stops scrolling while a dialog is open – counted, so stacked dialogs unlock only once the last closes */
let locks = 0;
let saved: { overflow: string; gutter: string } | null = null;
function lockScroll() {
  if (locks++ > 0) return;
  const html = document.documentElement;
  // The scrollbar's room is kept, so the page doesn't shift sideways
  const bar = window.innerWidth - html.clientWidth;
  saved = { overflow: html.style.overflow, gutter: html.style.scrollbarGutter };
  html.style.overflow = "hidden";
  if (bar > 0) html.style.scrollbarGutter = "stable";
}
function unlockScroll() {
  if (--locks > 0 || !saved) return;
  locks = 0;
  const html = document.documentElement;
  html.style.overflow = saved.overflow;
  html.style.scrollbarGutter = saved.gutter;
  saved = null;
}

/* ---------- Styles ---------- */

const css = /* css */ `
/* Colors and motion as variables – they read Alter's v2 tokens, with v2 values as fallbacks */
.ui-dlg {
  --ui-dlg-scrim: rgba(10, 10, 10, 0.32);
  --ui-dlg-surface: var(--bg, #ffffff);
  --ui-dlg-ink: var(--ink, #0a0a0a);
  --ui-dlg-text: var(--sub, #6b6b6b);
  --ui-dlg-line: var(--line, #e7e7e7);
  --ui-dlg-wash: var(--tile, #f5f5f5);
  --ui-dlg-wash-hi: var(--tile-hi, #ececec);
  --ui-dlg-primary: var(--primary, #0a0a0a);
  --ui-dlg-on-primary: var(--on-primary, #ffffff);
  --ui-dlg-danger: var(--refuse, #ff6b6b);
  --ui-dlg-shadow: 0 24px 64px rgba(10, 10, 10, 0.14);
  --ui-dlg-focus: var(--ink, #0a0a0a);
  --ui-dlg-ease: cubic-bezier(0.23, 1, 0.32, 1);

  /* The layer: the whole window (or its frame when contained), dimmed, the card in the middle */
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 24px 16px;
  border: 0;
  background: var(--ui-dlg-scrim);
  color: var(--ui-dlg-ink);
  overflow: hidden;
  overscroll-behavior: contain;
  container: ui-dlg / size;
  font-family: var(--font-sans, "Inter", ui-sans-serif, system-ui, sans-serif);
  font-size: 15px;
  line-height: 1.4;
  font-weight: 400;
  letter-spacing: -0.01em;
  text-align: start;
  -webkit-font-smoothing: antialiased;
  animation: ui-dlg-scrim 180ms ease-out both;
}
.ui-dlg:not([open]) { display: none; }
.ui-dlg::backdrop { background: transparent; }
.ui-dlg[data-contained] { position: absolute; z-index: 70; }
.ui-dlg *, .ui-dlg *::before, .ui-dlg *::after { box-sizing: border-box; }

/* One flat surface: header, content and actions on the same white card */
.ui-dlg__panel {
  --ui-dlg-w: 480px;
  position: relative;
  display: flex;
  flex-direction: column;
  width: var(--ui-dlg-w);
  max-width: 100%;
  max-height: 100%;
  min-height: 0;
  border-radius: 28px;
  background: var(--ui-dlg-surface);
  box-shadow: var(--ui-dlg-shadow);
  transform-origin: var(--ui-dlg-origin, 50% 50%);
  animation: ui-dlg-in 180ms ease-out both;
}
.ui-dlg__panel[data-size="sm"] { --ui-dlg-w: 420px; }
.ui-dlg__panel[data-size="lg"] { --ui-dlg-w: 720px; }
.ui-dlg__panel:focus { outline: none; }

.ui-dlg__card {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden auto;
}

/* The drag handle shows only on the phone sheet */
.ui-dlg__grab { flex: none; touch-action: none; }
.ui-dlg__handle { display: none; }

.ui-dlg__head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  padding: 24px 20px 0 28px;
}
.ui-dlg__head:not(:has(.ui-dlg__close)) { padding-inline-end: 28px; }
.ui-dlg__actions { display: flex; flex: none; align-items: center; gap: 8px; margin: -8px 0; }
.ui-dlg__head:last-child { padding-bottom: 24px; }
.ui-dlg__heading { display: grid; flex: 1; gap: 4px; min-width: 0; }
.ui-dlg__title { margin: 0; font-size: 18px; line-height: 26px; font-weight: 500; letter-spacing: -0.015em; color: var(--ui-dlg-ink); overflow-wrap: anywhere; }
.ui-dlg__desc { margin: 0; color: var(--ui-dlg-text); overflow-wrap: anywhere; }
/* With an illustration: it sits centred above a centred title, the × stays in its corner */
.ui-dlg__head[data-media] { position: relative; padding-inline: 72px; }
.ui-dlg__head[data-media] .ui-dlg__heading { justify-items: center; text-align: center; }
.ui-dlg__head[data-media] .ui-dlg__close { position: absolute; top: 24px; right: 20px; margin: 0; }
.ui-dlg__media { display: flex; justify-content: center; margin-bottom: 8px; }

/* The ×: a 44px grey circle with a 20px Phosphor icon */
.ui-dlg__close {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  margin: -8px 0 -8px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--ui-dlg-wash);
  color: var(--ui-dlg-ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 160ms ease, opacity 160ms ease, transform 160ms var(--ui-dlg-ease);
}
.ui-dlg__close svg { display: block; width: 20px; height: 20px; }
.ui-dlg__close:hover { background: var(--ui-dlg-wash-hi); }
.ui-dlg__close:active { transform: scale(0.94); }
.ui-dlg__close[data-hidden] { opacity: 0; pointer-events: none; }

.ui-dlg__body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 20px 28px 24px;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}

/* The actions: full-width pills, stacked, primary last so it sits under the thumb */
.ui-dlg__foot {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 0 28px 28px;
}

/* AlertDialog's own two buttons – pills: grey for the safe one, black for confirm, black with a red label for danger */
.ui-dlg__btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  padding: 0 24px;
  border: 0;
  border-radius: 999px;
  background: var(--ui-dlg-wash);
  color: var(--ui-dlg-ink);
  font: inherit;
  font-size: 16px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 160ms ease, color 160ms ease, transform 160ms var(--ui-dlg-ease), opacity 160ms ease;
}
.ui-dlg__btn:hover:not(:disabled) { background: var(--ui-dlg-wash-hi); }
.ui-dlg__btn[data-tone] { background: var(--ui-dlg-primary); color: var(--ui-dlg-on-primary); }
.ui-dlg__btn[data-tone="danger"] { color: var(--ui-dlg-danger); }
.ui-dlg__btn[data-tone]:hover { background: var(--ui-dlg-primary); opacity: 0.88; }
.ui-dlg__btn:active:not(:disabled):not([data-busy]) { transform: scale(0.97); }
.ui-dlg__btn:disabled { opacity: 0.4; cursor: default; }
.ui-dlg__btn-label { overflow: hidden; text-overflow: ellipsis; line-height: 20px; }
.ui-dlg__btn[data-busy] { cursor: progress; }
.ui-dlg__btn[data-busy] .ui-dlg__btn-label { visibility: hidden; }
.ui-dlg__spin {
  position: absolute;
  inset: 0;
  width: 16px;
  height: 16px;
  margin: auto;
  border: 2px solid currentColor;
  border-inline-end-color: transparent;
  border-radius: 50%;
  animation: ui-dlg-turn 700ms linear infinite;
}

.ui-dlg :is(.ui-dlg__close, .ui-dlg__btn):focus-visible {
  outline: 2px solid var(--ui-dlg-focus);
  outline-offset: 2px;
}

/* The way out: the backdrop fades, the card fades and settles to 0.98 */
.ui-dlg[data-leaving] { pointer-events: none; animation: ui-dlg-scrim-out ${EXIT_MS}ms ease-out both; }
.ui-dlg[data-leaving] .ui-dlg__panel { animation: ui-dlg-out 150ms ease-out both; }
.ui-dlg[data-leaving] .ui-dlg__panel[data-dragged] { animation: none; }

@keyframes ui-dlg-scrim { from { background-color: transparent; } }
@keyframes ui-dlg-scrim-out { to { background-color: transparent; } }
@keyframes ui-dlg-in { from { opacity: 0; transform: scale(0.98); } }
@keyframes ui-dlg-out { to { opacity: 0; transform: scale(0.98); } }
@keyframes ui-dlg-sheet-in { from { opacity: 0; transform: translateY(24px); } }
@keyframes ui-dlg-sheet-out { to { opacity: 0; transform: translateY(24px); } }
@keyframes ui-dlg-turn { to { transform: rotate(1turn); } }

/* Phones (or a narrow frame): a sheet on the bottom edge – drag it down to dismiss */
@container ui-dlg (max-width: 520px) {
  .ui-dlg__panel {
    width: calc(100% + 32px);
    max-width: none;
    max-height: calc(100% - 16px);
    margin: auto -16px -24px;
    padding-bottom: env(safe-area-inset-bottom);
    border-end-start-radius: 0;
    border-end-end-radius: 0;
    animation: ui-dlg-sheet-in 180ms ease-out both;
  }
  .ui-dlg__handle { display: block; width: 40px; height: 5px; margin: 8px auto 0; border-radius: 999px; background: var(--ui-dlg-line); }
  .ui-dlg__grab { cursor: grab; }
  .ui-dlg__head { padding: 14px 16px 0 20px; }
  .ui-dlg__body { padding: 16px 20px 20px; }
  .ui-dlg__foot { padding: 0 20px 20px; }
  .ui-dlg[data-leaving] .ui-dlg__panel { animation: ui-dlg-sheet-out 150ms ease-out both; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-dlg__panel, .ui-dlg[data-leaving] .ui-dlg__panel { animation-name: ui-dlg-fade; }
  .ui-dlg__spin { animation-duration: 1.6s; }
}
@keyframes ui-dlg-fade { from { opacity: 0; } }

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> */
:where(.dark, [data-theme="dark"]) .ui-dlg {
  --ui-dlg-scrim: rgba(0, 0, 0, 0.6);
  --ui-dlg-surface: var(--bg, #0e0e10);
  --ui-dlg-ink: var(--ink, #f5f5f5);
  --ui-dlg-text: var(--sub, #a1a1aa);
  --ui-dlg-line: var(--line, #27272a);
  --ui-dlg-wash: var(--tile, #18181b);
  --ui-dlg-wash-hi: var(--tile-hi, #232327);
  --ui-dlg-primary: var(--primary, #f5f5f5);
  --ui-dlg-on-primary: var(--on-primary, #0a0a0a);
  --ui-dlg-shadow: 0 0 0 1px var(--ui-dlg-line), 0 24px 64px rgba(0, 0, 0, 0.5);
  --ui-dlg-focus: var(--ink, #f5f5f5);
  color-scheme: dark;
}
`;
