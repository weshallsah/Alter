"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CardBuilder } from "@/components/card-builder";
import { Button } from "@/components/ui/button";
import { api, usePoll } from "@/lib/client";
import { CHAT_KEY, MAX_TURNS, NO_KEY_MESSAGE, SUGGESTIONS, chatError, citationHref, keepClear, parseSavedChat, serializeChat, type ChatTurn, type SavedChat } from "@/lib/chat";
import { reveal } from "@/lib/reveal";
import type { ChatAnswer, Status } from "@/lib/types";

/** What must stay uncovered: the Approve and Reject buttons (marked data-keep-clear) and every confirm dialog. */
const PROTECTED = '[data-keep-clear], [role="alertdialog"]';
const PHONE = "(max-width: 639px)";

const LINKS_LABEL: Record<NonNullable<ChatAnswer["kind"]>, string> = {
  agent: "From:",
  app: "Go to:",
  policy: "Go to:",
  market: "",
  card: "",
  none: "",
};

function Typing() {
  return (
    <div role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
      <span className="flex gap-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="bg-muted-foreground size-1.5 rounded-full motion-safe:animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
        ))}
      </span>
      Alter is looking through your records…
    </div>
  );
}

function Answer({ turn, llmConfigured, onLink, onRetry }: { turn: ChatTurn; llmConfigured: boolean; onLink: (href: string) => void; onRetry: () => void }) {
  const r = turn.reply;
  if (turn.error) {
    return (
      <div role="alert" className="border-refuse/40 bg-refuse/10 space-y-2 rounded-lg border px-3 py-2 text-sm">
        <p>{turn.error}</p>
        {!turn.noKey && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  if (!r) return null;
  const linksLabel = LINKS_LABEL[r.kind ?? "agent"];
  return (
    <div className="space-y-2">
      <div className="bg-muted rounded-lg rounded-tl-sm px-3 py-2 text-sm">
        {r.kind === "market" && <p className="text-muted-foreground mb-1 text-xs font-medium">General explanation, not advice</p>}
        <p className="whitespace-pre-line">{r.answer}</p>
      </div>
      {r.citations.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs">
          {linksLabel && <span className="text-muted-foreground">{linksLabel}</span>}
          {r.citations.map((c) => (
            <a
              key={c.ref}
              href={citationHref(c)}
              onClick={(e) => {
                e.preventDefault();
                onLink(citationHref(c));
              }}
              className="bg-background inline-flex min-h-8 items-center rounded-md border px-2 font-medium hover:underline"
            >
              {c.label}
            </a>
          ))}
        </p>
      )}
      {r.cardRequest && (
        <div className="bg-background rounded-lg border p-3">
          <CardBuilder idPrefix={`chat-${turn.id}`} initialText={r.cardRequest} llmConfigured={llmConfigured} compact />
        </div>
      )}
    </div>
  );
}

/**
 * The assistant, as a pop-up on every page. A button at the bottom right opens a chat box above it
 * (full width from the bottom on a phone). The conversation is kept for the browser tab, so it
 * survives moving around the dashboard and reloads. It moves aside whenever it would cover the
 * Approve and Reject buttons or a confirm dialog. It only reads: it cannot trade, approve or change
 * anything; a new habit goes through the same build-and-confirm step as Teach, inside the box.
 */
export function ChatWidget() {
  const status = usePoll<Status>("/status", 30_000);
  const llmConfigured = status.data ? status.data.llmConfigured : true;
  const [chat, setChat] = useState<SavedChat>({ open: false, turns: [] });
  const [ready, setReady] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [movedAside, setMovedAside] = useState(false);
  const [hideLauncher, setHideLauncher] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    const saved = parseSavedChat(window.sessionStorage.getItem(CHAT_KEY));
    nextId.current = Math.max(0, ...saved.turns.map((t) => t.id)) + 1;
    setChat(saved);
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) window.sessionStorage.setItem(CHAT_KEY, serializeChat(chat));
  }, [chat, ready]);

  const setOpen = useCallback((open: boolean) => setChat((c) => ({ ...c, open })), []);

  // Never cover the Approve and Reject buttons or a confirm dialog: checked several times a second,
  // since the page scrolls, panels load and dialogs open without telling the chat.
  useEffect(() => {
    const check = () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(PROTECTED)].filter((el) => !root.current?.contains(el)).map((el) => el.getBoundingClientRect());
      const decision = keepClear(
        { panel: chat.open && panel.current ? panel.current.getBoundingClientRect() : null, launcher: launcher.current ? launcher.current.getBoundingClientRect() : null },
        boxes,
        { width: window.innerWidth, height: window.innerHeight },
      );
      if (decision.minimise) {
        setOpen(false);
        setMovedAside(true);
      }
      setHideLauncher(decision.hideLauncher);
    };
    check();
    const timer = setInterval(check, 250);
    window.addEventListener("scroll", check, { passive: true });
    return () => {
      clearInterval(timer);
      window.removeEventListener("scroll", check);
    };
  }, [chat.open, setOpen]);

  useEffect(() => {
    if (chat.open) input.current?.focus({ preventScroll: true });
  }, [chat.open]);
  // The "moved aside" note shows for a few seconds, then the button shrinks back.
  useEffect(() => {
    if (!movedAside) return;
    const t = setTimeout(() => setMovedAside(false), 6000);
    return () => clearTimeout(t);
  }, [movedAside]);

  // Keep the newest message in view.
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "end" });
  }, [chat.turns.length, busy, chat.open]);

  const send = async (q: string, replaceId?: number) => {
    const text = q.trim();
    if (text.length < 2 || busy) return;
    const id = replaceId ?? nextId.current++;
    setChat((c) => ({
      ...c,
      turns: (replaceId ? c.turns.map((t) => (t.id === id ? { id, question: text, reply: null, error: null } : t)) : [...c.turns, { id, question: text, reply: null, error: null }]).slice(-MAX_TURNS),
    }));
    if (!replaceId) setQuestion("");
    setBusy(true);
    try {
      const reply = await api<ChatAnswer>("/chat", "POST", { question: text });
      setChat((c) => ({ ...c, turns: c.turns.map((t) => (t.id === id ? { ...t, reply, error: null } : t)) }));
    } catch (err) {
      const e = chatError(err instanceof Error ? err.message : "unknown error");
      setChat((c) => ({ ...c, turns: c.turns.map((t) => (t.id === id ? { ...t, error: e.error, noKey: e.noKey } : t)) }));
    } finally {
      setBusy(false);
    }
  };

  const onLink = (href: string) => {
    // On a phone the box fills the screen: step aside so the owner sees what the link points at.
    if (window.matchMedia(PHONE).matches) setOpen(false);
    reveal(href);
  };

  const minimise = () => {
    setOpen(false);
    launcher.current?.focus();
  };

  return (
    <div ref={root}>
      {chat.open && (
        <div
          ref={panel}
          id="assistant"
          role="dialog"
          aria-modal="false"
          aria-labelledby="assistant-title"
          onKeyDown={(e) => {
            if (e.key === "Escape") minimise();
          }}
          className="bg-card fixed inset-x-0 bottom-0 z-40 flex h-[85dvh] flex-col rounded-t-xl border shadow-2xl sm:inset-x-auto sm:right-4 sm:bottom-22 sm:h-[min(36rem,calc(100dvh-8rem))] sm:w-[25rem] sm:rounded-xl"
        >
          <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 id="assistant-title" className="font-semibold">
                Ask Alter
              </h2>
              <p className="text-muted-foreground text-xs">Answers from your agent&apos;s records. It can&apos;t trade or change anything.</p>
            </div>
            <div className="flex shrink-0 gap-1">
              {chat.turns.length > 0 && (
                <Button variant="ghost" size="sm" className="h-10" onClick={() => setChat((c) => ({ ...c, turns: [] }))} disabled={busy}>
                  Clear
                </Button>
              )}
              <Button variant="outline" size="sm" className="h-10" onClick={minimise} aria-label="Minimise the chat">
                Minimise
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3" aria-live="polite">
            {chat.turns.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm">
                  Hi! I can tell you what your agent did and why, how to use this app, or what a market word means. I only read: I never trade or change your settings.
                </p>
                <ul className="space-y-2" aria-label="Suggested questions">
                  {SUGGESTIONS.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        disabled={!llmConfigured || busy}
                        onClick={() => void send(s)}
                        className="hover:bg-accent focus-visible:ring-foreground/50 min-h-11 w-full rounded-lg border px-3 py-2 text-left text-sm outline-none focus-visible:ring-[3px] disabled:opacity-50"
                      >
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ol ref={list} className="space-y-4">
              {chat.turns.map((t) => (
                <li key={t.id} className="space-y-2">
                  <p className="bg-primary text-primary-foreground ml-auto w-fit max-w-[85%] rounded-lg rounded-tr-sm px-3 py-2 text-sm">
                    <span className="sr-only">You asked: </span>
                    {t.question}
                  </p>
                  {t.reply === null && t.error === null ? <Typing /> : <Answer turn={t} llmConfigured={llmConfigured} onLink={onLink} onRetry={() => void send(t.question, t.id)} />}
                </li>
              ))}
            </ol>
          </div>

          <form
            className="space-y-2 border-t px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(question);
            }}
          >
            {!llmConfigured && (
              <p role="note" className="border-ask/50 bg-ask/10 rounded-md border px-3 py-2 text-xs">
                {NO_KEY_MESSAGE}
              </p>
            )}
            <div className="flex items-end gap-2">
              <label htmlFor="assistant-question" className="sr-only">
                Your question
              </label>
              <textarea
                ref={input}
                id="assistant-question"
                rows={2}
                maxLength={1000}
                disabled={!llmConfigured}
                placeholder={llmConfigured ? "Ask about your agent, the app or the market…" : "The assistant is off"}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(question);
                  }
                }}
                className="border-input placeholder:text-muted-foreground focus-visible:border-foreground/60 focus-visible:ring-foreground/30 min-h-11 flex-1 resize-none rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-[3px] disabled:opacity-50"
              />
              <Button type="submit" className="h-11" disabled={!llmConfigured || busy || question.trim().length < 2}>
                {busy ? "…" : "Send"}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">Enter sends, Shift+Enter adds a line.</p>
          </form>
        </div>
      )}

      <button
        ref={launcher}
        type="button"
        aria-expanded={chat.open}
        aria-controls="assistant"
        aria-hidden={hideLauncher || undefined}
        tabIndex={hideLauncher ? -1 : undefined}
        onClick={() => {
          setMovedAside(false);
          setOpen(!chat.open);
        }}
        title={movedAside ? "The chat moved aside so it doesn't cover a button you need to press." : undefined}
        className={`bg-primary text-primary-foreground focus-visible:ring-foreground/50 fixed right-4 bottom-4 z-40 h-14 min-w-14 items-center justify-center gap-2 rounded-full px-4 text-sm sm:px-5 font-semibold shadow-lg outline-none focus-visible:ring-[3px] focus-visible:ring-offset-2 ${chat.open ? "hidden sm:inline-flex" : "inline-flex"} ${hideLauncher ? "pointer-events-none opacity-0" : ""}`}
      >
        <span aria-hidden className="text-lg leading-none">
          {chat.open ? "▾" : "?"}
        </span>
        {movedAside && !chat.open ? (
          <span role="status">Chat moved aside so you can answer first</span>
        ) : (
          <span className="sr-only sm:not-sr-only">{chat.open ? "Minimise chat" : chat.turns.length > 0 ? "Back to chat" : "Ask Alter"}</span>
        )}
      </button>
    </div>
  );
}
