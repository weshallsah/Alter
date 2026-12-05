"use client";

import { canonicalTokenId } from "@alter/core";
import Link from "next/link";
import { useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import { customArmRequest } from "@/components/arm/model";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { cx } from "@/lib/cx";
import { useWallet } from "@/lib/wallet";
import { sizeOf } from "@/lib/card-size";
import { sideOf, type CardRow, type TradeSide } from "@/lib/types";
import { SideSwitch } from "./side-switch";
import { NumberField } from "./edit-tray";
import { MAKE_CARD_DEFAULTS, SIDE_DEFAULTS, madeTokenSymbol, parseMakeCard, type MakeCardForm } from "./make-card";
import { useLocal } from "./use-local";

const DEFAULT_CARD = parseMakeCard(MAKE_CARD_DEFAULTS);

/** A card the signed-in user types in themselves, armed through POST /cards like a pattern from another account. */
export function MakeCardTile({ account, cards, onArmed }: { account: string; cards: CardRow[] | null; onArmed: (cardId: string) => void }) {
  const [form, setForm] = useState<MakeCardForm>(MAKE_CARD_DEFAULTS);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [pendings, setPendings] = useLocal<Record<string, PendingArm>>("alter.habits.made.pending", {});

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
      sideOf(c.action) === sideOf(d.action) &&
      sizeOf(c.action) === sizeOf(d.action) &&
      c.conditions.priceChangePct === d.conditions.priceChangePct &&
      c.conditions.windowMin === d.conditions.windowMin &&
      c.conditions.minMinutesSinceLastTrade === d.conditions.minMinutesSinceLastTrade &&
      c.conditions.maxExposurePct === d.conditions.maxExposurePct,
  );
  const armed = parsed.ok && (same.length > 0 ? same.some((c) => c.status === "armed") : armedKey === key);
  const set = (k: keyof MakeCardForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const sell = form.side === "sell";
  const cantSell = useWallet().me?.vault?.canSell === false;
  const pickSide = (side: TradeSide) => setForm((f) => (f.side === side ? f : { ...f, side, ...SIDE_DEFAULTS[side] }));
  const symbol = madeTokenSymbol(form.token);
  // Only SAUCE has a known symbol; any other token shows just its ID.
  const known = symbol !== canonicalTokenId(form.token);

  return (
    <Tile label="Make your own card" className="lg:w-2/3" data-testid="make-card">
      <TileHead title="Make your own card" serif />
      <p className="mt-2 max-w-[520px] text-[15px] leading-[1.4] text-sub">Set the numbers yourself. Nothing is saved until you arm it.</p>
      <SideSwitch side={form.side} onChange={pickSide} className="mt-6" />
      {sell && cantSell ? (
        <p className="mt-3 text-[13px] leading-[18px] text-sub" data-testid="vault-cant-sell">
          Your vault was made before selling existed, so it can only buy.{" "}
          <Link href="/dashboard" className="text-ink underline underline-offset-4">
            Upgrade it on the Dashboard
          </Link>{" "}
          first.
        </p>
      ) : null}
      <form onSubmit={(e) => e.preventDefault()} aria-label="Your card" className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="flex h-[64px] items-center gap-3 rounded-[16px] bg-field px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink sm:col-span-2">
          <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-sub">Token</span>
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
        <NumberField label={sell ? "Sell after a rise of" : "Buy after a drop of"} unit="%" value={form.drop} onChange={set("drop")} name="drop" />
        <NumberField label="Within" unit="min" value={form.window} onChange={set("window")} name="window" step="1" />
        {sell ? (
          <NumberField label="Share of holding" unit="%" value={form.size} onChange={set("size")} name="size" />
        ) : (
          <NumberField label="Spend" unit="HBAR" value={form.size} onChange={set("size")} name="size" />
        )}
        <NumberField label="Then wait at least" unit="min" value={form.wait} onChange={set("wait")} name="wait" step="1" />
      </form>
      <p aria-live="polite" className="min-h-[26px] px-1 pt-2 text-[13px] leading-[18px] text-refuse">
        {parsed.ok ? "" : parsed.error}
      </p>
      <p className={cx("mt-2 text-[20px] leading-[1.35] tracking-[-0.015em] text-pretty", parsed.ok ? "text-ink" : "text-sub")} data-testid="made-sentence">
        {parsed.ok ? parsed.sentence : "Fix the numbers above to see your card."}
      </p>
      <p className="mt-2 text-[13px] leading-[1.4] text-sub">
        It runs beside your other cards, also other {parsed.ok ? parsed.tokenSymbol : symbol} cards. When several match one price move, only the one with the deepest trigger trades.
        {sell ? " A sale counts the HBAR it brings against your per-trade limit and daily cap, and needs a vault made since selling was added." : ""}
      </p>
      <div className="mt-6 sm:max-w-[320px]">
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
            setArmedKey(key);
            onArmed(cardId);
          }}
        />
      </div>
    </Tile>
  );
}
