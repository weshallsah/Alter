"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, onChanged } from "@/lib/client";
import { createPollGate } from "@/lib/poll-gate";
export { useNow } from "@/lib/hooks";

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
  const gate = useRef(createPollGate()).current;

  const load = useCallback(
    async (tick = false) => {
      const ticket = gate.start(tick);
      if (ticket === null) return;
      try {
        const data = await api<T>(path);
        if (gate.finish(ticket) && current.current === path) setState({ data, error: null, path });
      } catch (err) {
        if (gate.finish(ticket) && current.current === path) setState((s) => ({ ...s, error: err instanceof Error ? err.message : "Could not load." }));
      }
    },
    [path, gate],
  );

  useEffect(() => {
    if (!enabled) return;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, ms);
    return () => {
      gate.reset();
      clearInterval(timer);
    };
  }, [load, ms, enabled, gate]);

  useEffect(() => (enabled ? onChanged(() => void load()) : undefined), [load, enabled]);

  return state;
}
