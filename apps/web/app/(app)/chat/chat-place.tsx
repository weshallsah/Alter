"use client";

import { NotePencil, ShieldCheck } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConnectTray } from "@/components/connect-tray";
import { Illustration } from "@/components/illustration";
import { PlaceState } from "@/components/place";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import type { CardRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { starterPrompts } from "./chat-lib";
import { Composer, type ComposerHandle } from "./composer";
import { MessageView } from "./message";
import { useChat } from "./use-chat";

/** The conversation sits on the page in one 760 column; a 320 side column joins it on wide screens once there is something said. */
const GRID = "mx-auto flex w-full max-w-[1128px] justify-center gap-12";
/** main's bottom padding is cancelled so the composer docks on the bottom edge. */
const COLUMN = "flex w-full max-w-[760px] min-w-0 flex-col min-h-[calc(100dvh-140px)] md:min-h-[calc(100dvh-160px)] -mb-[calc(64px+env(safe-area-inset-bottom))] md:-mb-24";
const DOCK = "sticky bottom-0 z-20 bg-bg pt-3 pb-[env(safe-area-inset-bottom)]";
/** The column header (44) plus the conversation's top padding (24): the side column starts level with the first message. */
const FIRST_LINE = "pt-[68px]";

export function ChatPlace() {
  const wallet = useWallet();
  if (!wallet.checked) return <ChatSkeleton />;
  if (!wallet.me) {
    return (
      <PlaceState
        illustration="welcome"
        title="Connect your wallet to talk to Alter."
        hint="It answers from your own cards, decisions and vault, and never signs for you."
        action={<ConnectTray />}
      />
    );
  }
  return <Conversation accountId={wallet.me.accountId} />;
}

function Conversation({ accountId }: { accountId: string }) {
  const chat = useChat(accountId);
  const composer = useRef<ComposerHandle>(null);
  const [cards, setCards] = useState<Pick<CardRow, "status" | "tokenSymbol">[] | null>(null);

  useEffect(() => {
    let alive = true;
    setCards(null);
    api<{ cards: CardRow[] }>("/cards")
      .then((r) => alive && setCards(r.cards))
      .catch(() => alive && setCards([]));
    return () => {
      alive = false;
    };
  }, [accountId]);

  // Follow the answer while you are at the bottom; scrolling up to read stops the follow.
  const stick = useRef(true);
  useEffect(() => {
    const onScroll = () => {
      stick.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useLayoutEffect(() => {
    if (stick.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [chat.messages]);

  const send = (text: string) => {
    stick.current = true;
    void chat.send(text);
  };

  const noKey = chat.readiness === "no-key";
  const empty = chat.messages.length === 0;
  const prompts = cards ? starterPrompts(cards) : null;
  const canAsk = chat.readiness === "ready";
  const shownError =
    chat.error ?? (noKey && !empty ? "Chat needs a model key on this server." : chat.readiness === "unreachable" ? "The API is not reachable. Is it running?" : null);

  return (
    <div data-wide className={GRID}>
      <div className={COLUMN}>
        <header className="flex h-11 items-center justify-end">
          {!empty && !chat.streaming ? (
            <button type="button" onClick={chat.reset} aria-label="New chat" title="New chat" className="round-btn hover:bg-tile-hi">
              <NotePencil size={20} />
            </button>
          ) : null}
        </header>

        <section aria-label="Conversation" className={cx("flex flex-1 flex-col", empty ? "justify-center" : "gap-8 pt-6 pb-10")}>
          {empty ? (
            <Welcome noKey={noKey} prompts={noKey ? null : prompts} onPick={send} disabled={!canAsk} />
          ) : (
            chat.messages.map((m, i) => (
              <MessageView
                key={m.id}
                message={m}
                fresh={!chat.restored.has(m.id)}
                // Alter's face once per reply group.
                showAvatar={chat.messages[i - 1]?.role !== "assistant"}
                onBlock={chat.updateBlock}
                onEdit={(text) => composer.current?.fill(text)}
              />
            ))
          )}
        </section>

        <div className={DOCK}>
          {empty && !noKey ? (
            <div className="-mx-4 mb-3 overflow-x-auto px-4 [scrollbar-width:none] md:hidden">
              <Starters prompts={prompts} onPick={send} disabled={!canAsk} row />
            </div>
          ) : null}
          <Composer
            ref={composer}
            streaming={chat.streaming}
            disabled={!canAsk}
            onSend={send}
            onStop={chat.stop}
            error={shownError}
            onRetry={chat.error && !chat.streaming ? chat.retry : undefined}
            note={
              <>
                <ShieldCheck size={14} aria-hidden="true" className="flex-none" />
                <span className="md:hidden">Alter never signs. Your wallet does.</span>
                <span className="hidden md:inline">Alter never signs. Anything that moves funds opens a review your wallet signs.</span>
              </>
            }
          />
        </div>
      </div>

      {empty ? null : (
        <aside className="hidden w-[320px] flex-none lg:block" aria-label="Suggestions">
          <div className={cx("sticky top-0", FIRST_LINE)}>
            <h2 className="text-[15px] leading-5 font-medium tracking-[-0.01em] text-ink">Try asking</h2>
            <div className="mt-4">
              <Starters prompts={prompts} onPick={send} disabled={!canAsk || chat.streaming} />
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

function Welcome({ noKey, prompts, onPick, disabled }: { noKey: boolean; prompts: string[] | null; onPick: (p: string) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col items-center py-8 text-center">
      <Illustration name={noKey ? "error" : "chat"} size={160} eager />
      <h1 className="mt-6 max-w-[440px] font-serif text-[30px] leading-9 tracking-[-0.01em] text-balance text-ink">
        {noKey ? "Chat needs a model key on this server" : "Ask Alter about your cards"}
      </h1>
      <p className="mt-3 max-w-[420px] text-[15px] leading-[1.45] text-balance text-sub">
        {noKey ? "Everything else in Alter works without it." : "Teach it a card, ask why it did something, or tell it what to change."}
      </p>
      {noKey ? null : (
        <div className="mt-8 hidden max-w-[600px] md:block">
          <Starters prompts={prompts} onPick={onPick} disabled={disabled} center />
        </div>
      )}
    </div>
  );
}

/** Suggestions as soft pills: they wrap in a column, or run in one scrolling row above the composer on a phone. */
function Starters({ prompts, onPick, disabled, row, center }: { prompts: string[] | null; onPick: (p: string) => void; disabled: boolean; row?: boolean; center?: boolean }) {
  return (
    <ul className={cx("flex gap-2", row ? "w-max" : "flex-wrap", center && "justify-center")} aria-label="Try asking">
      {prompts
        ? prompts.map((p, i) => (
            <motion.li key={p} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }} className="flex">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(p)}
                className={cx(
                  "min-h-10 rounded-[20px] bg-bubble px-4 py-2.5 text-left text-[15px] leading-5 tracking-[-0.01em] text-ink transition-colors duration-150 hover:bg-tile-hi disabled:opacity-60",
                  row && "whitespace-nowrap",
                )}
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

function ChatSkeleton() {
  return (
    <div data-wide className={GRID} role="status" aria-label="Loading">
      <div className={COLUMN}>
        <div className="h-11" />
        <div className="flex flex-1 flex-col items-center justify-center">
          <Skeleton width={160} height={160} radius={32} />
          <Skeleton className="mt-6" width={320} height={32} radius={8} />
        </div>
        <div className={DOCK}>
          <Skeleton height={56} radius={28} />
          <div className="h-9" />
        </div>
      </div>
    </div>
  );
}
