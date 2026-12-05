"use client";

import { useEffect, useState } from "react";

/** Milliseconds since the epoch, updated every `ms`, for ages that tick on screen. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** A JSON value from sessionStorage, or null when absent, unreadable or on the server. */
export function readSession<T>(key: string): T | null {
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/** Stores a JSON value in sessionStorage; null removes it. */
export function writeSession(key: string, value: unknown): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full store: the in-memory copy still holds it for this tab.
  }
}
