"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

export interface Live<T> {
  data: T | null;
  error: string | null;
  /** The path the current data came from, so a panel can tell stale data during a range switch. */
  path: string | null;
}

/** Fetch `path` now and every `ms` while `enabled`; keeps the last good answer across errors and path changes. */
export function useLive<T>(path: string, ms: number, enabled = true): Live<T> {
  const [state, setState] = useState<Live<T>>({ data: null, error: null, path: null });
  const current = useRef(path);
  current.current = path;

  const load = useCallback(async () => {
    try {
      const data = await api<T>(path);
      if (current.current === path) setState({ data, error: null, path });
    } catch (err) {
      if (current.current === path) setState((s) => ({ ...s, error: err instanceof Error ? err.message : "Could not load." }));
    }
  }, [path]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, ms);
    return () => clearInterval(timer);
  }, [load, ms, enabled]);

  return state;
}

/** Milliseconds since the epoch, updated every `ms`, for ages that tick on screen. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}
