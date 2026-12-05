"use client";

import { canonicalTokenId } from "@alter/core";
import { useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import { customArmRequest } from "@/components/arm/model";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { cx } from "@/lib/cx";
import type { CardRow } from "@/lib/types";
import { NumberField } from "./edit-tray";
import { MAKE_CARD_DEFAULTS, madeTokenSymbol, parseMakeCard, type MakeCardForm } from "./make-card";
import { useLocal } from "./use-local";

const DEFAULT_CARD = parseMakeCard(MAKE_CARD_DEFAULTS);

/** A card the signed-in user types in themselves, armed through POST /cards like a pattern from another account. */
export function MakeCardTile({ account, cards, onArmed }: { account: string; cards: CardRow[] | null; onArmed: (cardId: string) => void }) {
  const [pendings, setPendings] = useLocal<Record<string, PendingArm>>("alter.habits.made.pending", {});
  return (
    <Tile label="Make your own card" className="lg:w-2/3" data-testid="make-card">
      <TileHead title="Make your own card" serif />
      <p className="mt-2 max-w-[520px] text-[15px] leading-[1.4] text-sub">Set the numbers yourself. Nothing is saved until you arm it.</p>
      <MakeCardBody account={account} cards={cards} onArmed={onArmed} pendings={pendings} setPendings={setPendings} />
    </Tile>
  );
}

/**
 * The form, the card sentence it makes and the Arm pill: the Habits tile and the chat block both use it.
 * `armedKey` is the request a card was armed from here, kept by the caller so a reload remembers it.
 */
export function MakeCardBody({
  account,
  cards,
  onArmed,
  pendings,
  setPendings,
  initial = MAKE_CARD_DEFAULTS,
  narrow,
  notes,
  armedKey: savedKey,
}: {
  account: string;
  cards: CardRow[] | null;
  onArmed: (cardId: string, key: string) => void;
  pendings: Record<string, PendingArm>;
  setPendings: (fn: (all: Record<string, PendingArm>) => Record<string, PendingArm>) => void;
  initial?: MakeCardForm;
  /** One column, for the chat panel. */
  narrow?: boolean;
  /** What Alter assumed when it read the card from the owner's words. */
  notes?: string | null;
  armedKey?: string | null;
}) {
  const [form, setForm] = useState<MakeCardForm>(initial);
  const [armedHere, setArmedHere] = useState<string | null>(savedKey ?? null);

  const parsed = parseMakeCard(form);
  const card = parsed.ok ? parsed : DEFAULT_CARD.ok ? DEFAULT_CARD : null;
  if (!card) return null;
  const request = customArmRequest(card.draft, card.sentence, "testnet");
  const key = `${account}|${JSON.stringify(request.body)}`;
  const d = card.draft;
  // Your cards with exactly these numbers decide; until the list shows one, a card armed here just now counts.
  const same = (cards ?? []).filter(
    (c) =>
      c.action.tokenOut === d.action.tokenOut &&
      c.action.sizeAmount === d.action.sizeAmount &&
      c.conditions.priceChangePct === d.conditions.priceChangePct &&
      c.conditions.windowMin === d.conditions.windowMin &&
      c.conditions.minMinutesSinceLastTrade === d.conditions.minMinutesSinceLastTrade &&
      c.conditions.maxExposurePct === d.conditions.maxExposurePct,
  );
  const armed = parsed.ok && (same.length > 0 ? same.some((c) => c.status === "armed") : armedHere === key);
  const set = (k: keyof MakeCardForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const symbol = madeTokenSymbol(form.token);
  // Only SAUCE has a known symbol; any other token shows just its ID.
  const known = symbol !== canonicalTokenId(form.token);

  return (
    <>
      <form onSubmit={(e) => e.preventDefault()} aria-label="Your card" className={cx("grid gap-2", narrow ? "mt-4" : "mt-6 sm:grid-cols-2")}>
        <label
          className={cx(
            "flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink",
            !narrow && "sm:col-span-2",
          )}
        >
          <span className={cx(narrow ? "w-[64px]" : "w-[112px]", "flex-none text-[13px] leading-[1.3] text-sub")}>Token</span>
          <input
            name="token"
            value={form.token}
            onChange={(e) => set("token")(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0.0.1183558"
            className="w-0 min-w-0 flex-1 bg-transparent text-right text-[17px] font-medium text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-grey"
          />
          {known ? <span className="flex-none text-[15px] text-grey">{symbol}</span> : null}
        </label>
        <NumberField label={form.rise ? "Buy after a rise of" : "Buy after a drop of"} unit="%" value={form.drop} onChange={set("drop")} name="drop" />
        <NumberField label="Within" unit="min" value={form.window} onChange={set("window")} name="window" step="1" />
        <NumberField label="Spend" unit="HBAR" value={form.size} onChange={set("size")} name="size" />
        <NumberField label="Then wait at least" unit="min" value={form.wait} onChange={set("wait")} name="wait" step="1" />
      </form>
      <p aria-live="polite" className="min-h-[26px] px-1 pt-2 text-[13px] leading-[18px] text-refuse">
        {parsed.ok ? "" : parsed.error}
      </p>
      <p
        className={cx(
          narrow ? "mt-1 text-[17px] leading-[1.45] tracking-[-0.01em]" : "mt-2 text-[20px] leading-[1.35] tracking-[-0.015em]",
          "text-pretty",
          parsed.ok ? "text-ink" : "text-sub",
        )}
        data-testid="made-sentence"
      >
        {parsed.ok ? parsed.sentence : "Fix the numbers above to see your card."}
      </p>
      {notes ? <p className="mt-2 text-[13px] leading-[1.4] text-sub">{notes}</p> : null}
      <p className="mt-2 text-[13px] leading-[1.4] text-sub">
        One card per token stays armed. Arming a new {parsed.ok ? parsed.tokenSymbol : symbol} card pauses the old one.
      </p>
      <div className={cx(narrow ? "mt-5" : "mt-6 sm:max-w-[320px]")}>
        <ArmTray
          key={key}
          request={request}
          tokenSymbol={card.tokenSymbol}
          label="Arm your card"
          armed={armed}
          disabledReason={parsed.ok ? null : "Fix the numbers above to arm it."}
          pending={pendings[key] ?? null}
          onPending={(p) =>
            setPendings((all) => {
              const next = { ...all };
              if (p) next[key] = p;
              else delete next[key];
              return next;
            })
          }
          onArmed={(cardId) => {
            setArmedHere(key);
            onArmed(cardId, key);
          }}
        />
      </div>
    </>
  );
}
