"use client";

import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";

/** The bucket (its start time) every chart's crosshair sits on, and which chart the pointer is in. */
export interface Hover {
  at: number;
  source: string;
}

interface HoverStore {
  get: () => Hover | null;
  set: (h: Hover | null) => void;
  subscribe: (fn: () => void) => () => void;
}

function createHoverStore(): HoverStore {
  let value: Hover | null = null;
  let pending: Hover | null | undefined;
  let frame = 0;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    // One update per frame however fast the pointer moves.
    set(h) {
      pending = h;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = pending ?? null;
        if (next?.at === value?.at && next?.source === value?.source) return;
        value = next;
        subs.forEach((fn) => fn());
      });
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

const HoverContext = createContext<HoverStore | null>(null);

export function HoverProvider({ children }: { children: ReactNode }) {
  const store = useMemo(createHoverStore, []);
  return <HoverContext.Provider value={store}>{children}</HoverContext.Provider>;
}

function useStore(): HoverStore {
  const store = useContext(HoverContext);
  if (!store) throw new Error("useHover needs <HoverProvider>");
  return store;
}

/** Subscribe only where the crosshair is drawn, so a pointer move never re-renders the chart's marks. */
export function useHover(): Hover | null {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}

export const useSetHover = () => useStore().set;
