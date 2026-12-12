"use client";

import { X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, memo, useState, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { TextMorph } from "@/components/tray";
import { CopyId, InlineIds } from "@/components/tx";
import { cx } from "@/lib/cx";
import { exitFast, spring } from "@/lib/motion";
import { ApprovalsBlock } from "./blocks/approvals-block";
import { CoachBlock } from "./blocks/coach-block";
import type { Update } from "./blocks/bits";
import { CharterBlock } from "./blocks/charter-block";
import { FundsBlock } from "./blocks/funds-block";
import { TradeBlock } from "./blocks/trade-block";
import { HabitsBlock } from "./blocks/habits-block";
import { MakeCardBlock } from "./blocks/make-card-block";
import { SuggestionsBlock } from "./blocks/suggestions-block";
import { VaultBlock } from "./blocks/vault-block";
import { parseRich, refPhrase, sourceLine, type Block, type ChatMessage, type Inline, type Para, type Source } from "./chat-lib";
import { CommandBlock } from "./command-block";

const enter = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: spring };
const AVATAR = 28;

export const MessageView = memo(function MessageView({
  message,
  fresh,
  showAvatar,
  onBlock,
  onSend,
  canSend,
}: {
  message: ChatMessage;
  /** False for messages restored from this device: they are already there, so they do not enter. */
  fresh: boolean;
  /** Alter's face shows on the first reply of a group only; tiles take the full width under it. */
  showAvatar: boolean;
  onBlock: (messageId: string, blockId: string, fn: (b: Block) => Block) => void;
  /** A suggestion tapped: sent as the owner's next message. */
  onSend: (text: string) => void;
  canSend: boolean;
}) {
  if (message.role === "user") {
    return (
      <motion.div {...(fresh ? enter : { initial: false })} className="flex justify-end pl-8">
        <p className="rounded-[22px] bg-bubble px-4 py-2.5 text-[15px] leading-[22px] tracking-[-0.01em] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          <span className="sr-only">You: </span>
          {message.text}
        </p>
      </motion.div>
    );
  }

  const streaming = message.status === "streaming";
  const waiting = streaming && !message.text && !message.blocks.length;
  const from = !streaming && message.text ? sourceLine(message.text, message.sources) : null;
  // The model can end a turn with nothing but quick replies: say so instead of leaving a bare row of pills.
  const noAnswer = message.status === "done" && !message.text.trim() && message.blocks.every((b) => b.type === "suggestions");
  return (
    <div className="flex gap-3" aria-busy={streaming}>
      <div className="flex-none" style={{ width: AVATAR }}>
        {showAvatar ? <Avatar agent size={AVATAR} label="Alter" /> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 pt-0.5">
        {waiting || (streaming && message.step) ? <Step label={message.step ?? "Thinking"} /> : null}
        {message.text ? <RichText text={message.text} streaming={streaming} sources={message.sources} /> : null}
        {noAnswer ? <p className="text-[15px] leading-[22px] tracking-[-0.01em] text-ink">I could not find an answer to that in your trades and decisions. Try asking another way, or pick one of these.</p> : null}
        <InlineIds>
          {message.blocks.map((b) => (
            <motion.div key={b.id} {...(fresh ? enter : { initial: false })} style={{ transformOrigin: "50% 0%" }} className="-ml-10">
              <BlockView block={b} update={(fn) => onBlock(message.id, b.id, fn as (b: Block) => Block)} onSend={onSend} canSend={canSend} />
            </motion.div>
          ))}
        </InlineIds>
        {from ? <p className="-mt-1 text-[13px] leading-[18px] text-sub">{from}</p> : null}
        {message.status === "stopped" ? <p className="text-[13px] text-sub">Stopped</p> : null}
      </div>
    </div>
  );
});

/** One block under an answer, each working fully in the chat. */
function BlockView({ block: b, update, onSend, canSend }: { block: Block; update: Update<Block>; onSend: (text: string) => void; canSend: boolean }) {
  switch (b.type) {
    case "command":
      return <CommandBlock command={b.command} done={b.done} onDone={(txIds) => update((x) => ({ ...x, done: { txIds } }) as Block)} />;
    case "make_card":
      return <MakeCardBlock block={b} update={update as Update<typeof b>} />;
    case "habits":
      return <HabitsBlock block={b} update={update as Update<typeof b>} />;
    case "funds":
    case "vault_setup":
      return <FundsBlock block={b} update={update as Update<typeof b>} />;
    case "trade":
      return <TradeBlock block={b} update={update as Update<typeof b>} />;
    case "approvals":
      return <ApprovalsBlock />;
    case "charter":
      return <CharterBlock id={b.id} />;
    case "vault":
      return <VaultBlock id={b.id} />;
    case "suggestions":
      return <SuggestionsBlock block={b} update={update as Update<typeof b>} onSend={onSend} disabled={!canSend} />;
    case "coach":
      return <CoachBlock block={b} update={update as Update<typeof b>} />;
  }
}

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

/** Which cited source is open under the answer, and how to open another. */
interface Opener {
  open: string | null;
  toggle: (ref: string) => void;
}

function RichText({ text, streaming, sources }: { text: string; streaming: boolean; sources: Record<string, Source> }) {
  const paras = onceEach(parseRich(text, streaming));
  const [open, setOpen] = useState<string | null>(null);
  const opener: Opener = { open, toggle: (ref) => setOpen((o) => (o === ref ? null : ref)) };
  const shown = open ? sources[open] : undefined;
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-[1.55] tracking-[-0.01em] text-pretty text-ink [overflow-wrap:anywhere]">
      {paras.map((p, i) =>
        p.t === "p" ? (
          <p key={i} className="whitespace-pre-line">
            <Inlines parts={p.inline} sources={sources} opener={opener} />
          </p>
        ) : (
          <List key={i} ordered={p.t === "ol"}>
            {p.items.map((item, j) => (
              <li key={j} className="pl-1">
                <Inlines parts={item} sources={sources} opener={opener} />
              </li>
            ))}
          </List>
        ),
      )}
      <AnimatePresence initial={false}>{shown ? <SourceDetail key={shown.ref} source={shown} onClose={() => setOpen(null)} /> : null}</AnimatePresence>
    </div>
  );
}

/** A cited source opened in place: its facts as rows, a transaction as text to copy. Nothing leaves the chat. */
function SourceDetail({ source, onClose }: { source: Source; onClose: () => void }) {
  const facts = source.facts ?? [];
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0, transition: spring }}
      exit={{ opacity: 0, transition: exitFast }}
      role="region"
      aria-label={source.label}
      className="rounded-[20px] bg-tile px-4 pt-3 pb-4"
      data-testid="source-detail"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium text-ink">{source.label}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex size-8 flex-none items-center justify-center rounded-full text-sub transition-colors hover:bg-tile-hi hover:text-ink"
        >
          <X size={14} weight="bold" />
        </button>
      </div>
      {facts.length ? (
        <dl className="mt-1 flex flex-col gap-2">
          {facts.map((f, i) => (
            <div key={i} className="flex gap-3 text-[13px] leading-[18px]">
              <dt className="w-[92px] flex-none text-sub">{f.label}</dt>
              <dd className="min-w-0 flex-1 text-ink">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1 text-[13px] leading-[18px] text-sub">No more detail for this one.</p>
      )}
      {source.txId ? (
        <div className="mt-2 flex gap-3 text-[13px] leading-[18px]">
          <span className="w-[92px] flex-none pt-1.5 text-sub">Transaction</span>
          <CopyId id={source.txId} className="min-w-0 flex-1 text-ink" />
        </div>
      ) : null}
    </motion.div>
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

function Inlines({ parts, sources, opener }: { parts: Inline[]; sources: Record<string, Source>; opener: Opener }) {
  return (
    <>
      {groupRefs(parts, sources).map((part, i) => (
        <Fragment key={i}>
          {part.t === "text" ? (
            part.v
          ) : part.t === "bold" ? (
            <strong className="font-medium">{part.v}</strong>
          ) : part.t === "refs" ? (
            <Cited refs={part.refs} sources={sources} opener={opener} />
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

/** Citations written into the sentence as underlined words; a tap opens the source's facts under the answer. */
function Cited({ refs, sources, opener }: { refs: string[]; sources: Record<string, Source>; opener: Opener }) {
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
            <SourceLink source={s} opener={opener}>
              {link}
            </SourceLink>
          </Fragment>
        );
      })}
    </>
  );
}

const LINK = "underline decoration-[color-mix(in_srgb,var(--ink)_35%,transparent)] decoration-1 underline-offset-[3px] transition-colors hover:decoration-ink";

function SourceLink({ source, opener, children }: { source: Source; opener: Opener; children: ReactNode }) {
  const open = opener.open === source.ref;
  return (
    <button type="button" onClick={() => opener.toggle(source.ref)} aria-expanded={open} className={cx(LINK, "cursor-pointer text-left", open && "decoration-ink")}>
      {children}
    </button>
  );
}
