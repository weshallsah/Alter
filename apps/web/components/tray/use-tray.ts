"use client";

import { useCallback, useId, useRef, useState, type RefObject } from "react";

export interface TrayHandle {
  id: string;
  open: boolean;
  /** True once the tray has opened, so the trigger knows to morph back on close. */
  opened: boolean;
  show: () => void;
  close: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** The trigger's surface classes, so the tray blooms from the trigger's own colour. */
  surfaceRef: RefObject<string | null>;
}

export function useTray(): TrayHandle {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const surfaceRef = useRef<string | null>(null);
  const show = useCallback(() => {
    setOpened(true);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  return { id, open, opened, show, close, triggerRef, surfaceRef };
}
