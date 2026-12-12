"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArmTray, type PendingArm } from "@/components/arm/arm-tray";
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
  const [armedHere, setArmedHere] = useState<string | null>(savedKey ?? null);
  // Several test stocks at once: the first drives the form above, each further one gets its own Arm button below.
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
  const request = customArmRequest(card.draft, card.sentence);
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
  const armed = parsed.ok && (same.length > 0 ? same.some((c) => c.status === "armed") : armedHere === key);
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
        <ArmTray
          key={key}
          request={request}
          tokenSymbol={card.tokenSymbol}
          label="Arm your card"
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
          onArmed={(cardId) => {
            setArmedHere(key);
            onArmed(cardId, key);
          }}
        />
        {selected
          .filter((a) => a !== form.token.trim().toLowerCase())
          .map((address) => (
            <ExtraArm
              key={address}
              account={account}
              cards={cards}
              form={{ ...form, token: address }}
              symbol={demo.find((t) => t.address === address)?.symbol}
              pendings={pendings}
              setPendings={setPendings}
              onArmed={onArmed}
            />
          ))}
      </div>
    </>
  );
}

/** One more token for the same habit: the same numbers as the form, armed on its own (each token is allowed on its own in the owner's wallet). */
function ExtraArm({
  account,
  cards,
  form,
  symbol,
  pendings,
  setPendings,
  onArmed,
}: {
  account: string;
  cards: CardRow[] | null;
  form: MakeCardForm;
  symbol?: string;
  pendings: Record<string, PendingArm>;
  setPendings: (fn: (all: Record<string, PendingArm>) => Record<string, PendingArm>) => void;
  onArmed: (cardId: string, key: string) => void;
}) {
  const [armedHere, setArmedHere] = useState<string | null>(null);
  const parsed = parseMakeCard(form, symbol);
  if (!parsed.ok) return null;
  const d = parsed.draft;
  const request = customArmRequest(d, parsed.sentence);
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
  const armed = same.length > 0 ? same.some((c) => c.status === "armed") : armedHere === key;
  return (
    <div className="mt-3" data-testid={`extra-arm-${parsed.tokenSymbol}`}>
      <p className="px-1 pb-2 text-[13px] leading-[18px] text-sub">{parsed.sentence}</p>
      <ArmTray
        key={key}
        request={request}
        tokenSymbol={parsed.tokenSymbol}
        label={`Arm for ${parsed.tokenSymbol}`}
        armed={armed}
        disabledReason={null}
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
  );
}
