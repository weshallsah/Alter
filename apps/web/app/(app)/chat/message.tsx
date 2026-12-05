"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { Fragment, memo, type ReactNode } from "react";
import { AccountChip } from "@/components/account-chip";
import { Avatar } from "@/components/avatar";
import { TextMorph } from "@/components/tray";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import { useWallet } from "@/lib/wallet";
import { CardPreview } from "./card-preview";
import { parseRich, type Block, type ChatMessage, type Inline, type Para, type Source } from "./chat-lib";
import { CommandBlock } from "./command-block";

const enter = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: spring };

export const MessageView = memo(function MessageView({
  message,
  accountId,
  fresh,
  onBlock,
}: {
  message: ChatMessage;
  /** Whose avatar the user's messages carry. */
  accountId: string;
  /** False for messages restored from this device: they are already there, so they do not enter. */
  fresh: boolean;
  onBlock: (messageId: string, blockId: string, fn: (b: Block) => Block) => void;
}) {
  if (message.role === "user") {
    return (
      <motion.div {...(fresh ? enter : { initial: false })} className="flex items-end justify-end gap-3">
        <p className="max-w-[80%] rounded-[22px] rounded-br-[8px] bg-bg px-4 py-2.5 text-[16px] leading-[1.45] tracking-[-0.01em] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          <span className="sr-only">You: </span>
          {message.text}
        </p>
        <Avatar accountId={accountId} size={32} />
      </motion.div>
    );
  }

  const streaming = message.status === "streaming";
  const waiting = streaming && !message.text && !message.blocks.length;
  return (
    <div className="flex gap-3" aria-busy={streaming}>
      <Avatar agent size={32} label="Alter" />
      <div className="flex min-w-0 flex-1 flex-col gap-3 pt-1">
        {waiting || (streaming && message.step) ? <Step label={message.step ?? "Thinking"} /> : null}
        {message.text ? <RichText text={message.text} streaming={streaming} sources={message.sources} /> : null}
        {message.blocks.map((b) => (
          <motion.div key={b.id} {...(fresh ? enter : { initial: false })} style={{ transformOrigin: "50% 0%" }}>
            {b.type === "card" ? (
              <CardPreview result={b.result} armed={b.armed} onArmed={(cardId, txIds) => onBlock(message.id, b.id, (x) => ({ ...x, armed: { cardId, txIds } }) as Block)} />
            ) : (
              <CommandBlock command={b.command} done={b.done} onDone={(txIds) => onBlock(message.id, b.id, (x) => ({ ...x, done: { txIds } }) as Block)} />
            )}
          </motion.div>
        ))}
        {message.status === "stopped" ? <p className="text-[13px] text-sub">Stopped</p> : null}
      </div>
    </div>
  );
});

/** What Alter is doing while there is nothing to read yet. The label morphs as the step changes. */
function Step({ label }: { label: string }) {
  return (
    <div role="status" className="flex h-6 items-center gap-2.5 text-[15px] tracking-[-0.01em] text-sub">
      <span aria-hidden="true" className="size-2 motion-safe:animate-pulse flex-none rounded-full bg-sub" />
      <TextMorph>{label}</TextMorph>
    </div>
  );
}

function RichText({ text, streaming, sources }: { text: string; streaming: boolean; sources: Record<string, Source> }) {
  const paras = onceEach(parseRich(text, streaming));
  return (
    <div className="flex flex-col gap-3 text-[16px] leading-[1.55] tracking-[-0.01em] text-pretty text-ink [overflow-wrap:anywhere]">
      {paras.map((p, i) =>
        p.t === "p" ? (
          <p key={i} className="whitespace-pre-line">
            <Inlines parts={p.inline} sources={sources} />
          </p>
        ) : (
          <List key={i} ordered={p.t === "ol"}>
            {p.items.map((item, j) => (
              <li key={j} className="pl-1">
                <Inlines parts={item} sources={sources} />
              </li>
            ))}
          </List>
        ),
      )}
    </div>
  );
}

/** Each source shows once per answer: later repeats of a ref are dropped. */
function onceEach(paras: Para[]): Para[] {
  const seen = new Set<string>();
  const keep = (parts: Inline[]) =>
    parts.filter((x) => {
      if (x.t !== "ref") return true;
      if (seen.has(x.ref)) return false;
      seen.add(x.ref);
      return true;
    });
  return paras.map((p) => (p.t === "p" ? { ...p, inline: keep(p.inline) } : { ...p, items: p.items.map(keep) }));
}

function List({ ordered, children }: { ordered: boolean; children: ReactNode }) {
  const cls = "flex flex-col gap-1.5 pl-5 marker:text-sub";
  return ordered ? <ol className={cx(cls, "list-decimal")}>{children}</ol> : <ul className={cx(cls, "list-disc")}>{children}</ul>;
}

function Inlines({ parts, sources }: { parts: Inline[]; sources: Record<string, Source> }) {
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part.t === "text" ? <Mentions text={part.v} /> : part.t === "bold" ? <strong className="font-medium">{part.v}</strong> : <SourceChip source={sources[part.ref]} />}
        </Fragment>
      ))}
    </>
  );
}

/** Your account and your vault, named in a reply, become chips: your face and "You", or "Your vault". */
function Mentions({ text }: { text: string }) {
  const wallet = useWallet();
  const ids: [string, "account" | "vault"][] = [];
  if (wallet.me) ids.push([wallet.me.accountId, "account"]);
  if (wallet.me?.vault) ids.push([wallet.me.vault.contractId, "vault"]);
  const known = ids.filter(([id]) => text.includes(id));
  if (known.length === 0) return text;
  const re = new RegExp(`(?<![\\d.])(${known.map(([id]) => id.replace(/\./g, "\\.")).join("|")})(?![\\d])`, "g");
  return text.split(re).map((piece, i) => {
    const hit = known.find(([id]) => id === piece);
    return hit ? (
      <AccountChip key={i} id={hit[0]} kind={hit[1]} actions={false} href={hit[1] === "vault" ? wallet.me?.vault?.url : undefined} className="mx-0.5 align-[-4px]" />
    ) : (
      piece
    );
  });
}

const VERDICT_DOT: Record<string, string> = { Allowed: "bg-allow", Asked: "bg-asked", Refused: "bg-refuse" };

/** A citation: where a number came from, linked to it. A ref no tool returned is not shown. */
function SourceChip({ source }: { source?: Source }) {
  if (!source) return null;
  const dot = source.kind === "decision" ? VERDICT_DOT[source.label.split(" ·")[0]!] : undefined;
  const inner = (
    <>
      {dot ? <span aria-hidden="true" className={cx("size-1.5 flex-none rounded-full", dot)} /> : null}
      <span className="truncate">{source.label}</span>
    </>
  );
  const cls =
    "source-chip ml-0.5 inline-flex h-5 max-w-[220px] translate-y-[-1px] items-center gap-1.5 rounded-full bg-bg px-2 align-middle text-[12px] leading-none tracking-normal text-sub no-underline transition-colors duration-150 hover:bg-tile-hi hover:text-ink";
  if (!source.url) return <span className={cls}>{inner}</span>;
  if (source.url.startsWith("/")) {
    return (
      <Link href={source.url} className={cls} title={`Open ${source.label}`}>
        {inner}
      </Link>
    );
  }
  return (
    <a href={source.url} target="_blank" rel="noreferrer" className={cls} title={`${source.label} on HashScan`}>
      {inner}
    </a>
  );
}
