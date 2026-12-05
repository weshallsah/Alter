"use client";

import { AgentEventSchema, AgentEventsResponseSchema, type AgentEvent, type AgentEventKind } from "@alter/core";
import { useCallback, useEffect, useRef, useState } from "react";

export type { AgentEvent, AgentEventKind, AgentSummary } from "@alter/core";

/** Events kept in memory; older ones fall off as new ones stream in. */
export const BUFFER_CAP = 1000;
export const PAGE_LIMIT = 200;
export const POLL_FALLBACK_MS = 3000;
/** Stream retry delays; the last one repeats. */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000, 30000] as const;
/** Reconnect delay after a stream that was open ends (the api closes each one after 5 min). */
export const RESUME_MS = 500;
/** A stream must have been open this long for its end to count as normal rather than a failure. */
export const STABLE_MS = 3000;
/** Failed stream attempts in a row before polling takes over. */
export const FALLBACK_AFTER = 2;
/** Failed polls in a row (with the stream also down) before the view says offline. */
export const OFFLINE_AFTER = 3;

export type StreamState = "connecting" | "live" | "reconnecting" | "offline";

/** One event from an SSE data line or an api row; null when it does not match the schema. */
export function parseEvent(raw: unknown): AgentEvent | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const r = AgentEventSchema.safeParse(value);
  return r.success ? r.data : null;
}

/** Newest first, one copy per id, at most `cap`. Returns `current` itself when nothing new came in. */
export function mergeEvents(current: AgentEvent[], incoming: AgentEvent[], cap = BUFFER_CAP): AgentEvent[] {
  if (incoming.length === 0) return current;
  const seen = new Set(current.map((e) => e.id));
  const fresh = incoming.filter((e) => !seen.has(e.id) && (seen.add(e.id), true));
  if (fresh.length === 0) return current;
  const all = current.concat(fresh).sort((a, b) => b.id - a.id);
  return all.length > cap ? all.slice(0, cap) : all;
}

export const maxId = (events: AgentEvent[]): number | null => (events.length ? events.reduce((m, e) => Math.max(m, e.id), events[0]!.id) : null);

export interface StreamDeps {
  fetch: typeof fetch;
  EventSource: typeof EventSource;
}

function defaultDeps(): StreamDeps {
  return { fetch: (...a) => globalThis.fetch(...a), EventSource: globalThis.EventSource };
}

async function getEvents(deps: StreamDeps, query: Record<string, string | number | undefined>): Promise<{ events: AgentEvent[]; cursor: number | null }> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") q.set(k, String(v));
  const res = await deps.fetch(`/api/agent/events?${q}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const msg = (body as { error?: unknown } | null)?.error;
    throw Object.assign(new Error(typeof msg === "string" ? msg : `The request failed (HTTP ${res.status}).`), { status: res.status });
  }
  // Rows that fail the schema are dropped one by one, so one odd row never blanks the console.
  const events = (Array.isArray((body as { events?: unknown })?.events) ? (body as { events: unknown[] }).events : []).map(parseEvent).filter((e): e is AgentEvent => e !== null);
  const parsed = AgentEventsResponseSchema.shape.cursor.safeParse((body as { cursor?: unknown })?.cursor);
  return { events, cursor: parsed.success ? parsed.data : maxId(events) };
}

export interface AgentStream {
  /** Newest first, at most BUFFER_CAP. */
  events: AgentEvent[];
  state: StreamState;
  /** How events arrive right now. */
  via: "stream" | "poll";
  /** True once the first page has answered (or failed). */
  loaded: boolean;
  /** Why the first page or the last poll failed, or null. */
  error: string | null;
  /** When the last event or heartbeat came in, ms since epoch. */
  lastSeenAt: number | null;
  loadOlder: () => Promise<void>;
  loadingOlder: boolean;
  /** False after a page back came up short, or once the buffer is full. */
  hasOlder: boolean;
}

/**
 * The agent's events: the latest page, then the live stream. Dedupes by id, keeps the newest BUFFER_CAP,
 * reconnects with backoff (resuming after the last id it holds), and polls every 3 s while the stream is down.
 */
export function useAgentStream({ enabled = true, deps: injected }: { enabled?: boolean; deps?: StreamDeps } = {}): AgentStream {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [state, setState] = useState<StreamState>("connecting");
  const [via, setVia] = useState<"stream" | "poll">("stream");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSeenAt, setLastSeenAt] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(true);
  const depsRef = useRef<StreamDeps | null>(injected ?? null);
  const cursor = useRef<number | null>(null);
  const buffer = useRef<AgentEvent[]>([]);

  const add = useCallback((incoming: AgentEvent[]) => {
    if (!incoming.length) return;
    const next = mergeEvents(buffer.current, incoming);
    const top = maxId(incoming);
    if (top !== null && (cursor.current === null || top > cursor.current)) cursor.current = top;
    if (next === buffer.current) return;
    buffer.current = next;
    setEvents(next);
    setLastSeenAt(Date.now());
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const deps = (depsRef.current ??= defaultDeps());
    let alive = true;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let stable: ReturnType<typeof setTimeout> | null = null;
    let poller: ReturnType<typeof setInterval> | null = null;
    let attempts = 0;
    let pollFails = 0;
    let polling = false;

    const stopPolling = () => {
      if (poller) clearInterval(poller);
      poller = null;
    };
    const pollOnce = async () => {
      if (polling || !alive) return;
      polling = true;
      try {
        const page = await getEvents(deps, { since: cursor.current ?? 0, limit: 500 });
        if (!alive) return;
        add(page.events);
        if (page.cursor !== null && (cursor.current === null || page.cursor > cursor.current)) cursor.current = page.cursor;
        // The stream took over while this poll was out: keep its events, not its status.
        if (!poller) return;
        pollFails = 0;
        setError(null);
        setVia("poll");
        setState("live");
      } catch (err) {
        if (!alive) return;
        pollFails += 1;
        setError((err as Error).message);
        if (pollFails >= OFFLINE_AFTER) setState("offline");
      } finally {
        polling = false;
      }
    };
    const startPolling = () => {
      if (poller || !alive) return;
      void pollOnce();
      poller = setInterval(() => void pollOnce(), POLL_FALLBACK_MS);
    };

    const connect = () => {
      if (!alive) return;
      const since = cursor.current;
      const es = new deps.EventSource(`/api/agent/stream${since !== null ? `?since=${since}` : ""}`);
      source = es;
      let openedAt: number | null = null;
      es.addEventListener("ready", () => {
        if (!alive || source !== es) return;
        openedAt = Date.now();
        pollFails = 0;
        setState("live");
        setError(null);
        setLastSeenAt(Date.now());
        // Polling and the retry count stand down only once the stream has stayed open a while.
        if (stable) clearTimeout(stable);
        stable = setTimeout(() => {
          if (!alive || source !== es) return;
          attempts = 0;
          stopPolling();
          setVia("stream");
        }, STABLE_MS);
      });
      es.addEventListener("agent_event", (msg) => {
        if (!alive || source !== es) return;
        const ev = parseEvent((msg as MessageEvent).data);
        if (ev) add([ev]);
      });
      es.addEventListener("ping", () => {
        if (alive && source === es) setLastSeenAt(Date.now());
      });
      es.onerror = () => {
        if (!alive || source !== es) return;
        // Our own backoff, resuming after the newest id held: also covers 429 and a session check, which EventSource gives up on.
        es.close();
        source = null;
        if (stable) clearTimeout(stable);
        // A stream that was open simply ended: resume at once and stay live; only a failed resume counts.
        if (openedAt !== null && Date.now() - openedAt >= STABLE_MS) {
          retry = setTimeout(connect, RESUME_MS);
          return;
        }
        const delay = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)]!;
        attempts += 1;
        if (attempts >= FALLBACK_AFTER) startPolling();
        if (!poller) setState("reconnecting");
        else if (pollFails >= OFFLINE_AFTER) setState("offline");
        retry = setTimeout(connect, delay);
      };
    };

    void (async () => {
      try {
        const page = await getEvents(deps, { limit: PAGE_LIMIT });
        if (!alive) return;
        add(page.events);
        if (page.cursor !== null && (cursor.current === null || page.cursor > cursor.current)) cursor.current = page.cursor;
        setHasOlder(page.events.length >= PAGE_LIMIT);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message);
      } finally {
        if (alive) setLoaded(true);
      }
      connect();
    })();

    return () => {
      alive = false;
      source?.close();
      source = null;
      if (retry) clearTimeout(retry);
      if (stable) clearTimeout(stable);
      stopPolling();
    };
  }, [enabled, add]);

  const loadOlder = useCallback(async () => {
    const oldest = buffer.current[buffer.current.length - 1];
    if (!oldest || buffer.current.length >= BUFFER_CAP) return setHasOlder(false);
    setLoadingOlder(true);
    try {
      const page = await getEvents((depsRef.current ??= defaultDeps()), { before: oldest.id, limit: PAGE_LIMIT });
      const next = mergeEvents(buffer.current, page.events);
      buffer.current = next;
      setEvents(next);
      setHasOlder(page.events.length >= PAGE_LIMIT && next.length < BUFFER_CAP);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  }, []);

  return { events, state, via, loaded, error, lastSeenAt, loadOlder, loadingOlder, hasOlder };
}

/**
 * A longer history of a few kinds (decisions, price reads, tick ends) than the live buffer holds,
 * refreshed now and then; panels merge it with the live buffer.
 */
export function useAgentHistory(kinds: AgentEventKind[], { limit = 500, refreshMs = 60_000, enabled = true, deps: injected }: { limit?: number; refreshMs?: number; enabled?: boolean; deps?: StreamDeps } = {}) {
  const key = kinds.join(",");
  const [state, setState] = useState<{ events: AgentEvent[] | null; error: string | null }>({ events: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    const deps = injected ?? defaultDeps();
    let alive = true;
    const load = async () => {
      try {
        const page = await getEvents(deps, { kind: key, limit });
        if (alive) setState({ events: page.events, error: null });
      } catch (err) {
        if (alive) setState((s) => ({ events: s.events, error: (err as Error).message }));
      }
    };
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, refreshMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [key, limit, refreshMs, enabled, injected]);
  return state;
}
