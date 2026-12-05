"use client";

import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Art } from "@/components/art";
import { ConnectTray } from "@/components/connect-tray";
import { PlaceState } from "@/components/place";
import { Skeleton } from "@/components/skeleton";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import type { CardRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { starterPrompts } from "./chat-lib";
import { Composer } from "./composer";
import { MessageView } from "./message";
import { useChat } from "./use-chat";

/** Main's own padding is cancelled so the composer can sit on the bottom edge and the column fills the screen. */
const COLUMN =
  "flex min-h-[calc(100dvh-104px)] flex-col -mb-[calc(112px+env(safe-area-inset-bottom))] md:min-h-[calc(100dvh-128px)] md:-mb-24";
const DOCK = "sticky bottom-0 z-20 bg-bg pt-2 pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-3";

export function ChatPlace() {
  const wallet = useWallet();
  if (!wallet.checked) return <ChatSkeleton />;
  if (!wallet.me) {
    return (
      <div className="pt-6">
        <PlaceState
          art="telephone"
          artWidth={92}
          title="Connect your wallet to talk to Alter."
          hint="It answers from your own cards, decisions and vault."
          action={<ConnectTray />}
        />
      </div>
    );
  }
  return <Conversation accountId={wallet.me.accountId} />;
}

function Conversation({ accountId }: { accountId: string }) {
  const chat = useChat(accountId);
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
  const shownError =
    chat.error ?? (noKey && !empty ? "Chat needs a model key on this server." : chat.readiness === "unreachable" ? "The API is not reachable. Is it running?" : null);

  return (
    <div className={COLUMN}>
      <div className={cx("flex flex-1 flex-col gap-7 pb-8", empty && noKey ? "justify-center" : "justify-end")}>
        {empty ? (
          noKey ? (
            <PlaceState art="telephone" artWidth={92} title="Chat needs a model key on this server." hint="Everything else in Alter works without it." />
          ) : (
            <Starters prompts={cards ? starterPrompts(cards) : null} onPick={send} disabled={chat.readiness !== "ready"} />
          )
        ) : (
          chat.messages.map((m) => <MessageView key={m.id} message={m} fresh={!chat.restored.has(m.id)} onBlock={chat.updateBlock} />)
        )}
      </div>
      <div className={DOCK}>
        <Composer
          streaming={chat.streaming}
          disabled={chat.readiness !== "ready"}
          onSend={send}
          onStop={chat.stop}
          error={shownError}
          onRetry={chat.error && !chat.streaming ? chat.retry : undefined}
          aside={
            !empty && !chat.streaming ? (
              <button type="button" onClick={chat.reset} className="more rounded px-1 text-[13px]">
                New chat
              </button>
            ) : null
          }
        />
      </div>
    </div>
  );
}

function Starters({ prompts, onPick, disabled }: { prompts: string[] | null; onPick: (p: string) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col items-center">
      <Art name="telephone" width={80} />
      <p className="mt-6 max-w-[380px] text-center text-[15px] leading-[1.4] tracking-[-0.01em] text-balance text-sub">
        Teach Alter a card, ask why it did something, or tell it what to change.
      </p>
      <ul className="mt-8 flex w-full flex-col gap-2" aria-label="Try asking">
        {prompts
          ? prompts.map((p, i) => (
              <motion.li key={p} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(p)}
                  className="group flex min-h-[52px] w-full items-center justify-between gap-4 rounded-[16px] bg-field px-4 py-3 text-left text-[15px] leading-[1.35] tracking-[-0.01em] text-ink transition-[background-color,transform] duration-150 hover:bg-chip active:scale-[0.99] disabled:opacity-60"
                >
                  <span>{p}</span>
                  <span aria-hidden="true" className="flex-none text-grey transition-transform duration-150 group-hover:translate-x-0.5">
                    ›
                  </span>
                </button>
              </motion.li>
            ))
          : [0, 1, 2].map((i) => (
              <li key={i}>
                <Skeleton className="h-[52px] w-full" radius={16} />
              </li>
            ))}
      </ul>
    </div>
  );
}

function ChatSkeleton() {
  return (
    <div className={COLUMN} role="status" aria-label="Loading">
      <div className="flex flex-1 flex-col items-center justify-end gap-2 pb-8">
        <Skeleton className="mb-6 h-[158px] w-[80px]" radius={12} />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[52px] w-full" radius={16} />
        ))}
      </div>
      <div className={DOCK}>
        <Skeleton className="h-[48px] w-full" radius={24} />
        <div className="h-[30px]" />
      </div>
    </div>
  );
}
