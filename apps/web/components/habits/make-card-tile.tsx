"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
import type { ArmRequest } from "@/components/arm/model";
import { customArmRequest } from "@/components/arm/model";
import { Tile, TileHead } from "@/components/dashboard/tile";
import { cx } from "@/lib/cx";
import { useTokenPool } from "@/lib/token-pool";
import { useWallet } from "@/lib/wallet";
import { sizeOf } from "@/lib/card-size";
import { sideOf, type CardRow, type TradeSide } from "@/lib/types";
import { SideSwitch } from "./side-switch";
import { loadDemoTokens, TokenPicker, type DemoToken } from "./token-picker";
import { NumberField } from "./edit-tray";
import { MAKE_CARD_DEFAULTS, PLACEHOLDER_TOKEN_ID, SIDE_DEFAULTS, parseMakeCard, type MakeCardForm } from "./make-card";
import { useLocal } from "./use-local";

const DEFAULT_CARD = parseMakeCard({ ...MAKE_CARD_DEFAULTS, token: PLACEHOLDER_TOKEN_ID });

/** A card the signed-in user types in themselves, armed through POST /cards like a pattern from another account. */
export function MakeCardTile({ account, cards, onArmed }: { account: string; cards: CardRow[] | null; onArmed: (cardId: string) => void }) {
  const [pendings, setPendings] = useLocal<Record<string, PendingArm>>("alter.habits.made.pending", {});
  return (
    <Tile label="Make your own card" data-testid="make-card">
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
  // The requests armed from here (one key per stock), until the card list shows them.
  const [armedHere, setArmedHere] = useState<string[]>(savedKey ? [savedKey] : []);
  // Several test stocks at once: the first drives the form above; all of them arm together from one button.
  const [selected, setSelected] = useState<string[]>([]);
  const [demo, setDemo] = useState<DemoToken[]>([]);
  useEffect(() => {
    let live = true;
    loadDemoTokens().then((t) => live && setDemo(t));
    return () => {
      live = false;
    };
  }, []);
  const cantSell = useWallet().me?.vault?.canSell === false;
  const pool = useTokenPool(form.token);
  // The symbol read from the token contract.
  // Until the pool is read, a stock Alter lists is named from that list, so the sentence never flashes a 0x address.
  const listed = demo.find((t) => t.address === form.token.trim().toLowerCase())?.symbol;
  const parsed = parseMakeCard(form, pool.state === "ready" ? pool.symbol : listed);
  const card = parsed.ok ? parsed : DEFAULT_CARD.ok ? DEFAULT_CARD : null;
  if (!card) return null;
  const main: Item = { ...itemFor(account, cards, card.draft, card.sentence, card.tokenSymbol, armedHere), ok: parsed.ok };
  // The same numbers for every further stock picked.
  const extras: Item[] = selected
    .filter((a) => a !== form.token.trim().toLowerCase())
    .flatMap((address) => {
      const p = parseMakeCard({ ...form, token: address }, demo.find((t) => t.address === address)?.symbol);
      return p.ok ? [{ ...itemFor(account, cards, p.draft, p.sentence, p.tokenSymbol, armedHere), ok: true }] : [];
    });
  const items = [main, ...extras];
  // Only the stocks not armed yet go in the flow; all armed shows "Armed".
  const toArm = items.filter((i) => !i.armed);
  const lead = toArm[0] ?? main;
  const armed = parsed.ok && toArm.length === 0;
  // Stable while the stocks picked stay the same, so arming one of them does not restart the flow.
  const key = items.map((i) => i.key).join("||");
  const set = (k: keyof MakeCardForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const sell = form.side === "sell";
  const rise = form.rise ?? sell;
  // A new side starts on its own numbers, and drops what a card taught in words set for the other side.
  const pickSide = (side: TradeSide) =>
    setForm((f) => {
      if (f.side === side) return f;
      const { rise: _r, exposure: _e, ...rest } = f;
      return { ...rest, side, ...SIDE_DEFAULTS[side] };
    });
  const buyEth = !sell && Number.isFinite(Number(form.size)) && Number(form.size) > 0 ? Number(form.size) : null;
  // Arming waits for a pool Alter can trade; a pool that could not be read is left to the api to check.
  const blocked = !parsed.ok ? "Fix the numbers above to arm it." : pool.state === "none" ? pool.message : null;

  return (
    <>
      <SideSwitch side={form.side} onChange={pickSide} className={narrow ? "mt-4" : "mt-6"} />
      {sell && cantSell ? (
        <p className="mt-3 text-[13px] leading-[18px] text-sub" data-testid="vault-cant-sell">
          Your vault was made before selling existed, so it can only buy.{" "}
          <Link href="/dashboard" className="text-ink underline underline-offset-4">
            Upgrade it on the Dashboard
          </Link>{" "}
          first.
        </p>
      ) : null}
      <TokenPicker
        value={form.token}
        onChange={set("token")}
        pool={pool}
        buyEth={buyEth}
        className="mt-4"
        {...(narrow ? {} : { selected, onSelectedChange: setSelected })}
      />
      <form onSubmit={(e) => e.preventDefault()} aria-label="Your card" className={cx("mt-1 grid gap-2", !narrow && "sm:grid-cols-2")}>
        <NumberField label={`${sell ? "Sell" : "Buy"} after a ${rise ? "rise" : "drop"} of`} unit="%" value={form.drop} onChange={set("drop")} name="drop" />
        <NumberField label="Within" unit="min" value={form.window} onChange={set("window")} name="window" step="1" />
        {sell ? (
          <NumberField label="Share of holding" unit="%" value={form.size} onChange={set("size")} name="size" />
        ) : (
          <NumberField label="Spend" unit="ETH" value={form.size} onChange={set("size")} name="size" />
        )}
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
        It runs beside your other cards. When several match one price move, only the one with the deepest trigger trades.
        {sell ? " A sale counts the ETH it brings against your per-trade limit and daily cap, and needs a vault made since selling was added." : ""}
      </p>
      <div className={cx(narrow ? "mt-5" : "mt-6 sm:max-w-[320px]")}>
        {extras.length > 0 ? (
          <ul className="mb-3 grid gap-1 px-1 text-[13px] leading-[18px] text-sub" data-testid="combined-arm-list">
            {items.map((i) => (
              <li key={i.key}>
                {i.sentence}
                {i.armed ? " Armed." : ""}
              </li>
            ))}
          </ul>
        ) : null}
        <ArmTray
          key={key}
          request={lead.request}
          tokenSymbol={lead.tokenSymbol}
          more={toArm.slice(1).map((i) => ({ request: i.request, tokenSymbol: i.tokenSymbol }))}
          label={toArm.length > 1 ? `Arm ${toArm.length} cards` : extras.length > 0 ? `Arm for ${lead.tokenSymbol}` : "Arm your card"}
          armed={armed}
          disabledReason={blocked}
          pending={pendings[key] ?? null}
          onPending={(p) =>
            setPendings((all) => {
              const next = { ...all };
              if (p) next[key] = p;
              else delete next[key];
              return next;
            })
          }
          onArmed={(cardId, req) => {
            const k = `${account}|${JSON.stringify(req.body)}`;
            setArmedHere((list) => [...list, k]);
            onArmed(cardId, k);
          }}
        />
      </div>
    </>
  );
}

interface Item {
  request: ArmRequest;
  tokenSymbol: string;
  sentence: string;
  key: string;
  armed: boolean;
  ok: boolean;
}

/** One stock's request, its key, and whether it is armed: by your cards with exactly these numbers, or, until the list shows one, armed here just now. */
function itemFor(account: string, cards: CardRow[] | null, d: CardDraftOf, sentence: string, tokenSymbol: string, armedHere: string[]): Omit<Item, "ok"> {
  const request = customArmRequest(d, sentence);
  const key = `${account}|${JSON.stringify(request.body)}`;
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
  const armed = same.length > 0 ? same.some((c) => c.status === "armed") : armedHere.includes(key);
  return { request, tokenSymbol, sentence, key, armed };
}

type CardDraftOf = Parameters<typeof customArmRequest>[0];
