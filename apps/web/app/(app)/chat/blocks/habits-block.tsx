"use client";

import { ArmTray } from "@/components/arm/arm-tray";
import { armCopy, armRequest } from "@/components/arm/model";
import { TokenMark } from "@/components/dashboard/rows";
import { EditTray } from "@/components/habits/edit-tray";
import { HabitHead, type CardState } from "@/components/habits/habit-card";
import { editedDraft, isEdited } from "@/components/habits/model";
import { useToast } from "@/components/toast";
import { api } from "@/lib/client";
import type { FoundHabit } from "@/lib/types";
import type { Block } from "../chat-lib";
import { BlockHead, type Update } from "./bits";
import { replayLine } from "./model";

type Habits = Extract<Block, { type: "habits" }>;

function stateOf(f: FoundHabit, b: Habits): CardState {
  if (b.armed?.[f.evidenceHash]) return "armed";
  if (b.pending?.[f.evidenceHash]) return "pending";
  if (!b.own) return null;
  const s = f.card?.status;
  return s === "armed" ? "armed" : s === "pending_allow" ? "pending" : s === "paused" ? "paused" : null;
}

/** Habits found in a trade history, as compact tiles: the sentence, its evidence and replay counts, then Arm, Change numbers and Reject. */
export function HabitsBlock({ block, update }: { block: Habits; update: Update<Habits> }) {
  const toast = useToast();
  const rejected = new Set(block.rejected ?? []);
  const own = block.own;
  const visible = block.habits.filter((f) => !rejected.has(f.evidenceHash) && !(own && f.card?.status === "rejected"));
  const hidden = block.habits.filter((f) => rejected.has(f.evidenceHash));
  const whose = own ? "your" : `${block.account}'s`;

  async function reject(f: FoundHabit) {
    update((b) => ({ ...b, rejected: [...new Set([...(b.rejected ?? []), f.evidenceHash])] }));
    if (!own) return;
    try {
      await api("/habits/reject", "POST", { token: f.habit.token });
    } catch (err) {
      toast({ title: `Could not save the rejection: ${(err as Error).message}`, tone: "error" });
    }
  }

  if (block.habits.length === 0) {
    return (
      <article className="tile p-5 md:p-5" data-testid="chat-habits">
        <BlockHead
          art="habits-read"
          title={block.tradeCount === 0 ? "No SaucerSwap trades found" : `No habit in ${whose} ${block.tradeCount} trades yet`}
          sub="Alter looks for a token bought at least 5 times after a drop of 0.2% or more."
        />
      </article>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-label={`Habits in ${whose} trades`} data-testid="chat-habits">
      <p className="pl-10 text-[13px] leading-[18px] text-sub tabular-nums">
        {own ? "Your" : `${block.account}'s`} {block.tradeCount} trade{block.tradeCount === 1 ? "" : "s"} on {block.network}
        {own ? "" : " · arming one makes a card for your vault"}
      </p>
      {visible.map((f) => (
        <HabitTile key={f.evidenceHash} found={f} block={block} update={update} onReject={() => void reject(f)} />
      ))}
      {hidden.length ? (
        <ul className="tile flex flex-col gap-3 p-5 md:p-5" aria-label="Rejected habits">
          {hidden.map((f) => (
            <li key={f.evidenceHash} className="flex items-center gap-3">
              <TokenMark symbol={f.tokenSymbol} tokenId={f.draft?.action?.tokenOut} size={32} />
              <span className="min-w-0 flex-1 truncate text-[15px] text-sub">Rejected</span>
              <button
                type="button"
                className="pill pill-secondary h-10 px-4 text-[14px]"
                onClick={() => update((b) => ({ ...b, rejected: (b.rejected ?? []).filter((h) => h !== f.evidenceHash) }))}
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function HabitTile({ found: f, block, update, onReject }: { found: FoundHabit; block: Habits; update: Update<Habits>; onReject: () => void }) {
  const hash = f.evidenceHash;
  const edit = block.edits?.[hash] ?? null;
  const draft = editedDraft(f.draft, edit);
  const state = stateOf(f, block);
  const request = armRequest({ found: f, draft, original: f.draft, own: block.own, learnedFrom: block.account, network: block.network });
  return (
    <article className="tile p-5 md:p-5" aria-label={`${f.tokenSymbol} habit`} data-testid="chat-habit">
      <HabitHead found={f} state={state} edited={isEdited(f.draft, edit)} />
      <p className="mt-4 text-[17px] leading-[1.45] tracking-[-0.01em] text-pretty text-ink">{f.sentence}</p>
      <p className="mt-2 text-[13px] leading-[1.4] text-sub">{replayLine(f.replay)}</p>
      <p className="mt-3 text-[14px] leading-[1.4] text-ink">
        <span className="text-sub">The card: </span>
        {armCopy(request, f.tokenSymbol).sentence}
      </p>
      <div className="mt-5 flex flex-col gap-2">
        <ArmTray
          request={request}
          tokenSymbol={f.tokenSymbol}
          label="Arm this card"
          armed={state === "armed"}
          disabledReason={block.network === "mainnet" ? "Alter trades on testnet, so mainnet habits are read-only." : null}
          pending={block.pending?.[hash] ?? null}
          onPending={(p) =>
            update((b) => {
              const next = { ...(b.pending ?? {}) };
              if (p) next[hash] = p;
              else delete next[hash];
              return { ...b, pending: next };
            })
          }
          onArmed={(cardId) => update((b) => ({ ...b, armed: { ...(b.armed ?? {}), [hash]: cardId } }))}
        />
        {state === null ? (
          <div className="flex gap-2">
            <EditTray
              current={draft}
              original={f.draft}
              tokenSymbol={f.tokenSymbol}
              windowMin={f.draft.conditions.windowMin}
              label="Change numbers"
              onSave={(e) =>
                update((b) => {
                  const next = { ...(b.edits ?? {}) };
                  if (e) next[hash] = e;
                  else delete next[hash];
                  return { ...b, edits: next };
                })
              }
            />
            <button type="button" className="pill pill-secondary" onClick={onReject}>
              Reject
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}
