"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/lib/client";
import { createSseParser, historyKey, loadHistory, newId, saveHistory, toWire, type Block, type ChatEvent, type ChatMessage } from "./chat-lib";

export type Readiness = "checking" | "ready" | "no-key" | "unreachable";

/** One conversation per account, kept on this device; answers stream from POST /api/chat. */
export function useChat(accountId: string | null) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<Readiness>("checking");
  /** Messages that were on screen before this visit; they appear without an entrance. */
  const [restored, setRestored] = useState<Set<string>>(new Set());
  const list = useRef<ChatMessage[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  /** The account whose saved messages are in state; nothing is saved before they are. */
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const commit = useCallback((next: ChatMessage[]) => {
    list.current = next;
    setMessages(next);
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    const saved = accountId ? loadHistory(localStorage.getItem(historyKey(accountId))) : [];
    setRestored(new Set(saved.map((m) => m.id)));
    commit(saved);
    setLoadedFor(accountId);
    setError(null);
    if (!accountId) return;
    let alive = true;
    setReadiness("checking");
    fetch("/api/chat", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { ready?: boolean } | null;
        if (alive) setReadiness(res.ok ? (body?.ready ? "ready" : "no-key") : "unreachable");
      })
      .catch(() => alive && setReadiness("unreachable"));
    return () => {
      alive = false;
    };
  }, [accountId, commit]);

  useEffect(() => {
    if (!accountId || loadedFor !== accountId || streaming) return;
    try {
      localStorage.setItem(historyKey(accountId), saveHistory(messages));
    } catch {
      // Storage full or blocked: the conversation still works for this visit.
    }
  }, [accountId, loadedFor, messages, streaming]);

  const patch = useCallback(
    (id: string, fn: (m: ChatMessage) => ChatMessage) => commit(list.current.map((m) => (m.id === id ? fn(m) : m))),
    [commit],
  );

  const apply = useCallback(
    (id: string, e: ChatEvent) => {
      if (e.event === "text") patch(id, (m) => ({ ...m, text: m.text + e.data.delta, step: undefined }));
      else if (e.event === "tool") {
        const d = e.data;
        if (d.name === "step") patch(id, (m) => ({ ...m, step: d.payload.label }));
        else if (d.name === "answer_sources") patch(id, (m) => ({ ...m, sources: { ...m.sources, ...Object.fromEntries(d.payload.map((s) => [s.ref, s])) } }));
        else if (d.name === "card_preview" && d.payload.status === "ok") {
          const result = d.payload;
          patch(id, (m) => ({ ...m, step: undefined, blocks: [...m.blocks, { type: "card", id: newId(), result }] }));
        } else if (d.name === "command") {
          const command = d.payload;
          patch(id, (m) => ({ ...m, step: undefined, blocks: [...m.blocks, { type: "command", id: newId(), command }] }));
        }
      } else if (e.event === "done") patch(id, (m) => ({ ...m, status: "done", step: undefined }));
      else if (e.event === "error") {
        setError(e.data.error);
        patch(id, (m) => ({ ...m, status: "error", step: undefined }));
      }
    },
    [patch],
  );

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || abortRef.current) return;
      const user: ChatMessage = { id: newId(), role: "user", text, blocks: [], sources: {}, status: "done" };
      const reply: ChatMessage = { id: newId(), role: "assistant", text: "", blocks: [], sources: {}, status: "streaming" };
      const history = [...list.current, user];
      commit([...history, reply]);
      setError(null);
      setStreaming(true);
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: toWire(history).slice(-60) }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").startsWith("text/event-stream")) {
          const body = await res.json().catch(() => null);
          if (res.status === 503) setReadiness("no-key");
          throw new Error(res.status === 401 ? "Your sign-in ended. Connect your wallet again." : errorMessage(res.status, body));
        }
        const feed = createSseParser((e) => apply(reply.id, e));
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          feed(value);
        }
        patch(reply.id, (m) => (m.status === "streaming" ? { ...m, status: "done", step: undefined } : m));
      } catch (err) {
        if (ac.signal.aborted) patch(reply.id, (m) => ({ ...m, status: "stopped", step: undefined }));
        else {
          setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Alter could not be reached. Check your connection.");
          patch(reply.id, (m) => ({ ...m, status: "error", step: undefined }));
        }
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
        // An answer that failed before saying anything leaves no empty bubble behind.
        commit(list.current.filter((m) => !(m.id === reply.id && m.status === "error" && !m.text && !m.blocks.length)));
        setStreaming(false);
      }
    },
    [apply, commit, patch],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  /** Ask the last question again after an error. */
  const retry = useCallback(() => {
    const all = list.current;
    const lastUser = [...all].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    commit(all.slice(0, all.lastIndexOf(lastUser)));
    void send(lastUser.text);
  }, [commit, send]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    commit([]);
    setError(null);
    if (accountId) localStorage.removeItem(historyKey(accountId));
  }, [accountId, commit]);

  const updateBlock = useCallback(
    (messageId: string, blockId: string, fn: (b: Block) => Block) =>
      patch(messageId, (m) => ({ ...m, blocks: m.blocks.map((b) => (b.id === blockId ? fn(b) : b)) })),
    [patch],
  );

  return { messages, streaming, error, readiness, restored, send, stop, retry, reset, updateBlock, clearError: () => setError(null) };
}
