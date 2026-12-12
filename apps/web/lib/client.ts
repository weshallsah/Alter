"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPollGate } from "./poll-gate";

export const POLL_MS = 3000;
/** A request with no answer by then fails, so a hung call never holds a poll forever. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** Fired on the window after any write succeeds, so every poller reads again now instead of at its next tick. */
export const CHANGED_EVENT = "alter:changed";

/** Run `fn` whenever a write went through anywhere in the app. Returns the unsubscribe. */
export function onChanged(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHANGED_EVENT, fn);
  return () => window.removeEventListener(CHANGED_EVENT, fn);
}

/** Turn an API error body into one line the owner can read. */
export function errorMessage(status: number, body: unknown): string {
  const b = body as { error?: string; issues?: { path?: (string | number)[]; message?: string }[] } | null;
  if (b?.error === "validation_error" && b.issues?.length) {
    return b.issues.map((i) => `${(i.path ?? []).join(".") || "input"}: ${i.message}`).join("; ");
  }
  if (typeof b?.error === "string") return b.error;
  return `The request failed (HTTP ${status}).`;
}

/** Call the API through the dashboard's own /api proxy. Throws an Error with a readable message. */
export async function api<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      cache: "no-store",
      // writes get the proxy's budget: a vault deploy can take longer than a read
      signal: AbortSignal.timeout(method === "GET" ? REQUEST_TIMEOUT_MS : path.startsWith("/vault") ? 180_000 : 60_000),
      ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    });
  } catch (err) {
    if ((err as Error | null)?.name === "TimeoutError") throw new Error("The dashboard server took too long to answer. Try again.");
    throw new Error("The dashboard server is not reachable.");
  }
  // A slow read (a vault's first history scan) keeps running on the server; ask again, it joins that scan and then answers from its cache.
  for (let tries = 0; method === "GET" && res.status === 504 && tries < 3; tries++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      res = await fetch(`/api${path}`, { method, cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      break;
    }
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw new Error(errorMessage(res.status, data));
  // Approvals hand off to their own success tray and drop the row themselves (dropPending); a refetch here would unmount it first.
  if (method !== "GET" && !path.startsWith("/approvals/") && typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED_EVENT));
  return data as T;
}

export interface Poll<T> {
  data: T | null;
  /** Why the latest poll failed, or null. The last good data is kept. */
  error: string | null;
  refresh: () => void;
}

/** Fetch `path` now and then every 3 seconds. */
export function usePoll<T>(path: string, intervalMs: number = POLL_MS): Poll<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gate = useRef(createPollGate()).current;

  const load = useCallback(
    async (tick = false) => {
      const ticket = gate.start(tick);
      if (ticket === null) return;
      try {
        const next = await api<T>(path);
        if (!gate.finish(ticket)) return;
        setData(next);
        setError(null);
      } catch (err) {
        if (gate.finish(ticket)) setError(err instanceof Error ? err.message : "Could not load.");
      }
    },
    [path, gate],
  );

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(true), intervalMs);
    return () => {
      gate.reset();
      clearInterval(timer);
    };
  }, [load, intervalMs, gate]);

  useEffect(() => onChanged(() => void load()), [load]);

  return { data, error, refresh: () => void load() };
}

/** Run one owner action: tracks "busy", the error and a success note. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const run = useCallback(async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const message = await fn();
      if (message) setNote(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, note, run };
}

/** 2 -> "2", 2.5 -> "2.5", 10.940105 -> "10.9401". */
export function fmt(n: number | null | undefined, digits = 4): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return String(Number(n.toFixed(digits)));
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
