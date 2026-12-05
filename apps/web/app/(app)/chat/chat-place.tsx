"use client";

import { ArrowRight } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Illustration } from "@/components/illustration";
import { ConnectTray } from "@/components/connect-tray";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { PlaceState } from "@/components/place";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import type { CardRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import { starterPrompts } from "./chat-lib";
import { Composer } from "./composer";
import { MessageView } from "./message";
import { useChat } from "./use-chat";

/** The conversation fills the screen; main's bottom padding is cancelled so the composer docks on the bottom edge. */
const COLUMN = "flex flex-col lg:col-span-2 -mb-[calc(64px+env(safe-area-inset-bottom))] md:-mb-24";
const CONVERSATION = "tile flex min-h-[calc(100dvh-236px)] flex-col md:min-h-[calc(100dvh-264px)]";
const DOCK = "sticky bottom-0 z-20 bg-bg pt-3 pb-[calc(8px+env(safe-area-inset-bottom))] md:pb-4";
const GRID = "flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start";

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
        <section aria-label="Conversation" className={CONVERSATION}>
          <div className={cx("flex flex-1 flex-col gap-7", empty ? "justify-center" : "justify-end")}>
            {empty ? (
              <Welcome noKey={noKey}>
                {noKey ? null : (
                  <div className="mt-8 w-full max-w-[520px] lg:hidden">
                    <Starters prompts={prompts} onPick={send} disabled={!canAsk} />
                  </div>
                )}
              </Welcome>
            ) : (
              chat.messages.map((m) => <MessageView key={m.id} message={m} accountId={accountId} fresh={!chat.restored.has(m.id)} onBlock={chat.updateBlock} />)
            )}
          </div>
        </section>
        <div className={DOCK}>
          <Composer
            streaming={chat.streaming}
            disabled={!canAsk}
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

      <aside className="hidden flex-col gap-4 lg:sticky lg:top-6 lg:flex" aria-label="About chat">
        <Tile index={1} label="Try asking">
          <TileHead title="Try asking" />
          <div className="mt-4">
            <Starters prompts={prompts} onPick={send} disabled={!canAsk || chat.streaming} />
          </div>
        </Tile>
        <Tile index={2} label="Alter never signs">
          <TileHead title="Alter never signs" />
          <p className="mt-3 text-[15px] leading-[1.45] text-sub">
            It can teach a card, answer from your own decisions, and prepare a change. Anything that moves funds or changes your vault opens a review your wallet signs.
          </p>
        </Tile>
      </aside>
    </div>
  );
}

function Welcome({ noKey, children }: { noKey: boolean; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center py-6 text-center">
      <Illustration name={noKey ? "error" : "chat"} size={160} />
      <p className="mt-6 max-w-[440px] font-serif text-[26px] leading-[1.2] tracking-[-0.01em] text-balance text-ink">
        {noKey ? "Chat needs a model key on this server." : "Ask Alter about your cards."}
      </p>
      <p className="mt-3 max-w-[400px] text-[15px] leading-[1.4] text-balance text-sub">
        {noKey ? "Everything else in Alter works without it." : "Teach it a card, ask why it did something, or tell it what to change."}
      </p>
      {children}
    </div>
  );
}

function Starters({ prompts, onPick, disabled }: { prompts: string[] | null; onPick: (p: string) => void; disabled: boolean }) {
  return (
    <ul className="flex w-full flex-col gap-1" aria-label="Try asking">
      {prompts
        ? prompts.map((p, i) => (
            <motion.li key={p} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 * i }}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(p)}
                className="group -mx-3 flex min-h-[52px] w-[calc(100%+24px)] items-center justify-between gap-4 rounded-[16px] px-3 py-2.5 text-left text-[15px] leading-[1.35] tracking-[-0.01em] text-ink transition-colors hover:bg-tile-hi disabled:opacity-60"
              >
                <span>{p}</span>
                <ArrowRight size={16} weight="bold" aria-hidden="true" className="flex-none text-sub transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </motion.li>
          ))
        : [0, 1, 2].map((i) => (
            <li key={i} className="py-2">
              <Skeleton height={20} radius={6} />
            </li>
          ))}
    </ul>
  );
}

function ChatSkeleton() {
  return (
    <div data-wide className={GRID} role="status" aria-label="Loading">
      <div className={COLUMN}>
        <div className={cx(CONVERSATION, "items-center justify-center")}>
          <Skeleton width={44} height={44} radius="50%" />
          <Skeleton className="mt-5" width={280} height={26} radius={8} />
        </div>
        <div className={DOCK}>
          <Skeleton height={56} radius={28} />
          <div className="h-[30px]" />
        </div>
      </div>
      <div className="hidden flex-col gap-4 lg:flex">
        <div className="tile">
          <Skeleton width={120} height={18} radius={6} />
          <div className="mt-5 flex flex-col gap-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={20} radius={6} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
