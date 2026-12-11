"use client";

import { NotePencil, ShieldCheck, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { forwardRef, useEffect, useLayoutEffect, useRef } from "react";
import { Avatar } from "@/components/avatar";
import { Illustration } from "@/components/illustration";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import { Composer, type ComposerHandle } from "./composer";
import { MessageView } from "./message";
import type { useChat } from "./use-chat";

export type Chat = ReturnType<typeof useChat>;

export const CHAT_TITLE = "Alter";
export const CHAT_SUB = "Answers from your own decisions";

/** The conversation: your messages as pills on the right, Alter's as plain text, and under it the blocks you act in. */
export function Conversation({ chat, prompts, onSend }: { chat: Chat; prompts: string[] | null; onSend: (text: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  // Follow the answer while you are at the bottom; scrolling up to read stops the follow.
  const stick = useRef(true);
  const scroller = () => root.current?.closest<HTMLElement>("[data-chat-scroll], .ui-dlg__body") ?? null;
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    const onScroll = () => (stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 80);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  useLayoutEffect(() => {
    const el = scroller();
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages]);

  const send = (text: string) => {
    stick.current = true;
    onSend(text);
  };
  const noKey = chat.readiness === "no-key";

  if (chat.messages.length === 0) {
    return (
      <div ref={root} className="flex min-h-full flex-col items-center justify-center py-6 text-center">
        <Illustration name={noKey ? "error" : "chat"} size={96} eager />
        <h2 className="mt-4 font-serif text-[24px] leading-[30px] tracking-[-0.01em] text-balance text-ink">
          {noKey ? "Chat needs a model key on this server" : "Do it all from here"}
        </h2>
        <p className="mt-2 max-w-[300px] text-[14px] leading-5 text-balance text-sub">
          {noKey ? "Everything else in Alter works without it." : "Make a card, find your habits, fund your vault, or ask why it did something."}
        </p>
        {noKey ? null : (
          <div className="mt-6">
            <Starters prompts={prompts} onPick={send} disabled={chat.readiness !== "ready"} />
          </div>
        )}
      </div>
    );
  }

  return (
    <section ref={root} aria-label="Conversation" className="flex flex-col gap-6 py-2">
      {chat.messages.map((m, i) => (
        <MessageView
          key={m.id}
          message={m}
          fresh={!chat.restored.has(m.id)}
          // Alter's face once per reply group.
          showAvatar={chat.messages[i - 1]?.role !== "assistant"}
          onBlock={chat.updateBlock}
          onSend={send}
          canSend={!chat.streaming && chat.readiness === "ready"}
        />
      ))}
    </section>
  );
}

/** Suggestions as soft pills that wrap. */
function Starters({ prompts, onPick, disabled }: { prompts: string[] | null; onPick: (p: string) => void; disabled: boolean }) {
  return (
    <ul className="flex flex-wrap justify-center gap-2" aria-label="Try asking">
      {prompts
        ? prompts.map((p, i) => (
            <motion.li key={p} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }} className="flex">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(p)}
                className="min-h-10 rounded-[20px] bg-bubble px-4 py-2.5 text-left text-[14px] leading-5 tracking-[-0.01em] text-ink transition-colors duration-150 hover:bg-tile-hi disabled:opacity-60"
              >
                {p}
              </button>
            </motion.li>
          ))
        : [168, 216, 132].map((w, i) => (
            <li key={i}>
              <Skeleton width={w} height={40} radius={20} />
            </li>
          ))}
    </ul>
  );
}

/** The composer with the chat's state wired in, and the quiet line under it. */
export const ChatComposer = forwardRef<ComposerHandle, { chat: Chat; onSend: (text: string) => void }>(function ChatComposer({ chat, onSend }, ref) {
  const noKey = chat.readiness === "no-key";
  const shownError =
    chat.error ?? (noKey && chat.messages.length ? "Chat needs a model key on this server." : chat.readiness === "unreachable" ? "The API is not reachable. Is it running?" : null);
  return (
    <Composer
      ref={ref}
      streaming={chat.streaming}
      disabled={chat.readiness !== "ready"}
      onSend={onSend}
      onStop={chat.stop}
      error={shownError}
      onRetry={chat.error && !chat.streaming ? chat.retry : undefined}
      note={
        <>
          <ShieldCheck size={14} aria-hidden="true" className="flex-none" />
          <span>Answers come from your trades and decisions. Alter gives no investment advice.</span>
        </>
      }
    />
  );
});

const HEAD_BTN =
  "inline-flex size-9 flex-none items-center justify-center rounded-full bg-tile text-ink transition-colors duration-150 hover:bg-tile-hi focus-visible:outline-2 focus-visible:outline-ink";

export function NewChatButton({ chat }: { chat: Chat }) {
  if (!chat.messages.length || chat.streaming) return null;
  return (
    <button type="button" onClick={chat.reset} aria-label="New chat" title="New chat" className={HEAD_BTN}>
      <NotePencil size={18} />
    </button>
  );
}

/** The popover's header: Alter's face and name, a new chat and a close. */
export function ChatHeader({ chat, onClose, titleId }: { chat: Chat; onClose: () => void; titleId: string }) {
  return (
    <header className="flex flex-none items-center gap-3 px-5 pt-4 pb-3">
      <Avatar agent size={28} label="Alter" />
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="text-[15px] leading-5 font-medium tracking-[-0.01em] text-ink">
          {CHAT_TITLE}
        </h2>
        <p className="truncate text-[13px] leading-[18px] text-sub">{CHAT_SUB}</p>
      </div>
      <NewChatButton chat={chat} />
      <button type="button" onClick={onClose} aria-label="Close chat" title="Close" className={cx(HEAD_BTN)}>
        <X size={18} weight="bold" />
      </button>
    </header>
  );
}
