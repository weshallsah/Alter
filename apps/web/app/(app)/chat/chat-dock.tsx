"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { Dialog } from "@/components/ui/dialog";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import type { CardRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { starterPrompts } from "./chat-lib";
import { CHAT_SUB, CHAT_TITLE, ChatComposer, ChatHeader, Conversation, NewChatButton } from "./chat-panel";
import type { ComposerHandle } from "./composer";
import { useChat } from "./use-chat";

const DockContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({ open: false, setOpen: () => {} });

/** Opens or closes the chat popover from anywhere in the app. */
export const useChatDock = () => useContext(DockContext);

/** Old /chat links: the page under it is the Dashboard, with the chat open on top. */
export function OpenChat() {
  const { setOpen } = useChatDock();
  useEffect(() => setOpen(true), [setOpen]);
  return null;
}

/**
 * Chat as a popover, not a place: a launcher in the bottom right of every signed-in page opens it.
 * The conversation lives here, above the pages, so it carries on while closed and across pages.
 */
export function ChatDock({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const accountId = wallet.me?.accountId ?? null;
  return (
    <DockContext.Provider value={{ open, setOpen }}>
      {children}
      {accountId ? <Dock key={accountId} accountId={accountId} open={open} setOpen={setOpen} /> : null}
    </DockContext.Provider>
  );
}

const PHONE = "(max-width: 639px)";
function usePhone() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(PHONE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

function Dock({ accountId, open, setOpen }: { accountId: string; open: boolean; setOpen: (open: boolean) => void }) {
  const chat = useChat(accountId);
  const phone = usePhone();
  const reduce = useReducedMotion();
  const launcher = useRef<HTMLButtonElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const titleId = useId();

  // The first prompts come from your real cards, fetched the first time the chat opens.
  const [cards, setCards] = useState<Pick<CardRow, "status" | "tokenSymbol">[] | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    api<{ cards: CardRow[] }>("/cards")
      .then((r) => setCards(r.cards))
      .catch(() => setCards([]));
  }, [open]);
  const prompts = cards ? starterPrompts(cards) : null;

  // A reply that lands while the chat is closed puts a dot on the launcher until you open it.
  const [unread, setUnread] = useState(false);
  const wasStreaming = useRef(false);
  useEffect(() => {
    if (wasStreaming.current && !chat.streaming && !open) setUnread(true);
    wasStreaming.current = chat.streaming;
  }, [chat.streaming, open]);
  useEffect(() => {
    if (open) setUnread(false);
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }, [setOpen]);

  // Open: the focus goes to the composer (the phone sheet's dialog does this itself).
  useEffect(() => {
    if (!open || phone) return;
    const id = requestAnimationFrame(() => composer.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, phone]);

  // Escape closes the popover, unless a review is open over it: that Escape is the review's.
  useEffect(() => {
    if (!open || phone) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, phone, close]);

  const send = (text: string) => void chat.send(text);
  const edit = (text: string) => composer.current?.fill(text);
  const conversation = <Conversation chat={chat} prompts={prompts} onSend={send} onEdit={edit} />;

  return (
    <>
      <AnimatePresence>
        {open && !phone ? (
          <motion.div
            key="chat"
            id="alter-chat"
            role="dialog"
            aria-labelledby={titleId}
            initial={{ opacity: 0, scale: reduce ? 1 : 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: reduce ? 1 : 0.96 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            style={{ transformOrigin: "100% 100%" }}
            className="fixed right-6 bottom-[92px] z-40 flex h-[600px] max-h-[80vh] w-[400px] flex-col overflow-hidden rounded-[28px] bg-bg shadow-[0_0_0_1px_var(--line),0_16px_48px_rgba(10,10,10,0.08)]"
          >
            <ChatHeader chat={chat} onClose={close} titleId={titleId} />
            <div data-chat-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
              {conversation}
            </div>
            <div className="flex-none px-4 pt-2">
              <ChatComposer ref={composer} chat={chat} onSend={send} />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {phone ? (
        <Dialog
          open={open}
          onOpenChange={(v) => (v ? setOpen(true) : close())}
          className="chat-sheet"
          title={
            <span className="flex items-center gap-3">
              <Avatar agent size={28} label="" />
              {CHAT_TITLE}
            </span>
          }
          description={<span className="block truncate pl-10">{CHAT_SUB}</span>}
          actions={<NewChatButton chat={chat} />}
          closeLabel="Close chat"
          footer={<ChatComposer ref={composer} chat={chat} onSend={send} />}
        >
          {conversation}
        </Dialog>
      ) : null}

      <motion.button
        ref={launcher}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-label={unread ? "Chat with Alter, new reply" : "Chat with Alter"}
        aria-expanded={open}
        aria-controls={open && !phone ? "alter-chat" : undefined}
        whileHover={reduce ? undefined : { scale: 1.02 }}
        whileTap={reduce ? undefined : { scale: 0.97 }}
        className={cx(
          "fixed z-40 flex items-center justify-center rounded-full bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
          "right-4 bottom-[calc(16px+env(safe-area-inset-bottom))] size-[52px] sm:right-6 sm:bottom-6 sm:size-14",
        )}
      >
        <Avatar agent size={40} label="" />
        {unread ? <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-3.5 rounded-full bg-lime shadow-[0_0_0_2px_var(--bg)]" /> : null}
      </motion.button>
    </>
  );
}
