"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { Fragment, memo, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { TextMorph } from "@/components/tray";
import { cx } from "@/lib/cx";
import { spring } from "@/lib/motion";
import { CardPreview } from "./card-preview";
import { parseRich, refPhrase, sourceLine, type Block, type ChatMessage, type Inline, type Para, type Source } from "./chat-lib";
import { CommandBlock } from "./command-block";

const enter = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: spring };
const AVATAR = 28;

export const MessageView = memo(function MessageView({
  message,
  fresh,
  showAvatar,
  onBlock,
  onEdit,
}: {
  message: ChatMessage;
  /** False for messages restored from this device: they are already there, so they do not enter. */
  fresh: boolean;
  /** Alter's face shows on the first reply of a group only. On a phone, tiles take the full width under it. */
  showAvatar: boolean;
  onBlock: (messageId: string, blockId: string, fn: (b: Block) => Block) => void;
  /** Puts a card's words back in the composer to change. */
  onEdit: (text: string) => void;
}) {
  if (message.role === "user") {
    return (
      <motion.div {...(fresh ? enter : { initial: false })} className="flex justify-end pl-10">
        <p className="rounded-[24px] bg-bubble px-5 py-3 text-[16px] leading-6 tracking-[-0.01em] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          <span className="sr-only">You: </span>
          {message.text}
        </p>
      </motion.div>
    );
  }

  const streaming = message.status === "streaming";
  const waiting = streaming && !message.text && !message.blocks.length;
  const from = !streaming && message.text ? sourceLine(message.text, message.sources) : null;
  return (
    <div className="flex gap-3" aria-busy={streaming}>
      <div className="flex-none" style={{ width: AVATAR }}>
        {showAvatar ? <Avatar agent size={AVATAR} label="Alter" /> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 pt-0.5">
        {waiting || (streaming && message.step) ? <Step label={message.step ?? "Thinking"} /> : null}
        {message.text ? <RichText text={message.text} streaming={streaming} sources={message.sources} /> : null}
        {message.blocks.map((b) => (
          <motion.div key={b.id} {...(fresh ? enter : { initial: false })} style={{ transformOrigin: "50% 0%" }} className="-ml-10 sm:ml-0">
            {b.type === "card" ? (
              <CardPreview
                result={b.result}
                armed={b.armed}
                onEdit={() => onEdit(b.result.card.sourceText || b.result.sentence)}
                onArmed={(cardId, txIds) => onBlock(message.id, b.id, (x) => ({ ...x, armed: { cardId, txIds } }) as Block)}
              />
            ) : (
              <CommandBlock command={b.command} done={b.done} onDone={(txIds) => onBlock(message.id, b.id, (x) => ({ ...x, done: { txIds } }) as Block)} />
            )}
          </motion.div>
        ))}
        {from ? <p className="-mt-1 text-[13px] leading-[18px] text-sub">{from}</p> : null}
        {message.status === "stopped" ? <p className="text-[13px] text-sub">Stopped</p> : null}
      </div>
    </div>
  );
});

/** What Alter is doing while there is nothing to read yet. The label morphs as the step changes. */
function Step({ label }: { label: string }) {
  return (
    <div role="status" className="flex h-7 items-center gap-2.5 text-[15px] tracking-[-0.01em] text-sub">
      <span aria-hidden="true" className="size-2 flex-none rounded-full bg-sub motion-safe:animate-pulse" />
      <TextMorph>{label}</TextMorph>
    </div>
  );
}

/** A run of citations side by side, read as one phrase. */
type Part = Inline | { t: "refs"; refs: string[] };

function RichText({ text, streaming, sources }: { text: string; streaming: boolean; sources: Record<string, Source> }) {
  const paras = onceEach(parseRich(text, streaming));
  return (
    <div className="flex flex-col gap-3 text-[16px] leading-[1.6] tracking-[-0.01em] text-pretty text-ink [overflow-wrap:anywhere]">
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

/** Each source shows once per answer, and only one a tool gave: later repeats and unknown refs are dropped. */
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

/** Refs separated by nothing but spaces become one phrase: "on 4 Dec at 14:02 and 5 Dec at 09:10". */
function groupRefs(parts: Inline[], sources: Record<string, Source>): Part[] {
  const out: Part[] = [];
  for (let i = 0; i < parts.length; i++) {
    const x = parts[i]!;
    if (x.t !== "ref") {
      out.push(x);
      continue;
    }
    if (!sources[x.ref]) continue;
    const prev = out.at(-1);
    const gap = prev?.t === "text" && !prev.v.trim() ? out.at(-2) : undefined;
    if (prev?.t === "refs") prev.refs.push(x.ref);
    else if (gap?.t === "refs") {
      out.pop();
      gap.refs.push(x.ref);
    } else out.push({ t: "refs", refs: [x.ref] });
  }
  return out;
}

function List({ ordered, children }: { ordered: boolean; children: ReactNode }) {
  const cls = "flex flex-col gap-1.5 pl-5 marker:text-sub";
  return ordered ? <ol className={cx(cls, "list-decimal")}>{children}</ol> : <ul className={cx(cls, "list-disc")}>{children}</ul>;
}

function Inlines({ parts, sources }: { parts: Inline[]; sources: Record<string, Source> }) {
  return (
    <>
      {groupRefs(parts, sources).map((part, i) => (
        <Fragment key={i}>
          {part.t === "text" ? (
            part.v
          ) : part.t === "bold" ? (
            <strong className="font-medium">{part.v}</strong>
          ) : part.t === "refs" ? (
            <Cited refs={part.refs} sources={sources} />
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

/** Citations written into the sentence as underlined words that open the source. */
function Cited({ refs, sources }: { refs: string[]; sources: Record<string, Source> }) {
  const list = refs.map((r) => sources[r]!);
  return (
    <>
      {list.map((s, i) => {
        const { lead, link } = refPhrase(s, i === 0 || list[i - 1]!.kind !== s.kind);
        const join = i === 0 ? "" : i === list.length - 1 ? " and " : ", ";
        return (
          <Fragment key={s.ref}>
            {join}
            {lead}
            <SourceLink source={s}>{link}</SourceLink>
          </Fragment>
        );
      })}
    </>
  );
}

const LINK = "underline decoration-[color-mix(in_srgb,var(--ink)_35%,transparent)] decoration-1 underline-offset-[3px] transition-colors hover:decoration-ink";

function SourceLink({ source, children }: { source: Source; children: ReactNode }) {
  if (!source.url) return <span>{children}</span>;
  if (source.url.startsWith("/")) {
    return (
      <Link href={source.url} className={LINK}>
        {children}
      </Link>
    );
  }
  return (
    <a href={source.url} target="_blank" rel="noreferrer" className={LINK} title="Open on HashScan">
      {children}
    </a>
  );
}
