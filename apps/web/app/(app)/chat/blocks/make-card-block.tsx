"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { TokenMark } from "@/components/dashboard/rows";
import { Chip } from "@/components/dashboard/tile";
import { formFromDraft, MAKE_CARD_DEFAULTS } from "@/components/habits/make-card";
import { MakeCardBody } from "@/components/habits/make-card-tile";
import { api } from "@/lib/client";
import type { CardRow } from "@/lib/types";
import { useWallet } from "@/lib/wallet";
import type { Block } from "../chat-lib";
import type { Update } from "./bits";

type MakeCard = Extract<Block, { type: "make_card" }>;

/** The make-your-own-card form in the chat, prefilled from the owner's words when they gave a rule; Arm runs the whole flow in place. */
export function MakeCardBlock({ block, update }: { block: MakeCard; update: Update<MakeCard> }) {
  const wallet = useWallet();
  const [cards, setCards] = useState<CardRow[] | null>(null);
  const load = useCallback(() => {
    api<{ cards: CardRow[] }>("/cards").then(
      (r) => setCards(r.cards),
      () => setCards([]),
    );
  }, []);
  useEffect(load, [load]);
  // The form opens on the numbers it was shown with; what the owner types after stays in the form.
  const initial = useMemo(() => (block.prefill ? formFromDraft(block.prefill.card) : MAKE_CARD_DEFAULTS), [block.prefill]);
  const account = wallet.me?.accountId;
  if (!account) return null;

  const p = block.prefill;
  // With no exposure limit the default applies, which is not worth a line; anything else Alter assumed is.
  const assumed = p ? p.assumptions.filter((a) => !(p.card.conditions.maxExposurePct >= 100 && /exposure/i.test(a))) : [];
  const notes = [...block.questions, ...assumed].join(" ") || null;

  return (
    <article className="tile p-5 md:p-5" aria-label={p ? `${p.tokenSymbol} card` : "Make a card"} data-testid="chat-make-card">
      <div className="flex items-center gap-3">
        <TokenMark symbol={p?.tokenSymbol ?? "tAAPL"} />
        <p className="min-w-0 flex-1 truncate text-[17px] leading-6 font-medium tracking-[-0.01em] text-ink">{p ? `${p.tokenSymbol} card` : "Make a card"}</p>
        <Chip>{block.armed ? "Armed" : "Draft"}</Chip>
      </div>
      <p className="mt-2 text-[14px] leading-5 text-sub">Set the numbers. Nothing is saved until you arm it.</p>
      <MakeCardBody
        narrow
        account={account}
        cards={cards}
        initial={initial}
        notes={notes}
        armedKey={block.armed?.key ?? null}
        pendings={block.pending ?? {}}
        setPendings={(fn) => update((b) => ({ ...b, pending: fn(b.pending ?? {}) }))}
        onArmed={(cardId, key) => {
          update((b) => ({ ...b, armed: { cardId, key } }));
          load();
        }}
      />
    </article>
  );
}
