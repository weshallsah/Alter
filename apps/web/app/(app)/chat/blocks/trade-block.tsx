"use client";

import { useState } from "react";
import { NumberField } from "@/components/habits/edit-tray";
import { SignTray } from "@/components/sign-tray";
import { TextMorph, TrayTrigger, useTray } from "@/components/tray";
import { CopyId } from "@/components/tx";
import { api } from "@/lib/client";
import type { Call } from "@/lib/types";
import { hbarText } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import type { Block } from "../chat-lib";
import { BlockHead, type Update } from "./bits";

type Trade = Extract<Block, { type: "trade" }>;

/** What POST /trade/prepare returns beside the call: the live quote the minimum was taken from. */
export interface TradeQuote {
  side: "buy" | "sell";
  tokenId: string;
  symbol: string;
  amountIn: string;
  expectedOut: string;
  minOut: string;
  outUnit: string;
  slippageBps: number;
}

/** A plain positive decimal, as the api takes it; an error in words; or null while empty. */
export function readTradeAmount(text: string, held: number | null, unit: string): { amount: string } | { error: string } | null {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return { error: "Give a plain number, like 2 or 0.5." };
  if (!(Number(t) > 0)) return { error: "The amount must be more than 0." };
  if (held !== null && Number(t) > held) return { error: `The vault holds ${hbarText(held)} ${unit}.` };
  return { amount: t };
}

/**
 * Buy or sell a token now, from the owner's vault. The owner signs one ownerSwap or ownerSell in their own
 * wallet; the agent is not involved and nothing trades until they sign. The api quotes the price and sets
 * the minimum the trade must return, so a price that moves too far reverts it instead of filling it.
 */
export function TradeBlock({ block, update }: { block: Trade; update: Update<Trade> }) {
  const vault = useVaultState();
  const tray = useTray();
  const buy = block.side === "buy";
  const unit = buy ? "HBAR" : block.tokenSymbol;
  const [text, setText] = useState(block.amount ? String(block.amount) : "");
  const [quote, setQuote] = useState<TradeQuote | null>(null);
  const view = vault.view;
  const held = view ? (buy ? view.balanceHbar : (view.tokens.find((t) => t.tokenId === block.tokenId)?.amount ?? 0)) : null;
  const read = readTradeAmount(text, held, unit);
  const ok = read !== null && !("error" in read);
  // Frozen when the tray opens, so the review stays the trade that was offered.
  const [shown, setShown] = useState("");
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setQuote(null);
      setShown(ok ? read.amount : "");
    }
  }

  const title = buy ? `Buy ${block.tokenSymbol}` : `Sell ${block.tokenSymbol}`;
  const sub = held === null ? "From your vault, signed by you" : `Your vault holds ${hbarText(held)} ${unit}`;
  const label = ok ? (buy ? `Buy ${block.tokenSymbol} with ${read.amount} HBAR` : `Sell ${read.amount} ${block.tokenSymbol}`) : title;
  const done = block.done;

  return (
    <article className="tile flex flex-col gap-4 p-5 md:p-5" aria-label={title} data-testid="chat-trade">
      <BlockHead art={buy ? "deposit" : "withdraw"} title={title} sub={sub} />
      <div>
        <NumberField label={buy ? "HBAR to spend" : `${block.tokenSymbol} to sell`} unit={unit} value={text} onChange={setText} name="trade-amount" />
        <p aria-live="polite" className="min-h-[22px] px-1 pt-1.5 text-[13px] leading-[18px] text-refuse">
          {read && "error" in read ? read.error : ""}
        </p>
        <p className="px-1 text-[13px] leading-[18px] text-sub">You sign this trade yourself, now. It doesn't wait for a card or the agent.</p>
      </div>
      {done?.txIds.length ? (
        <p className="-mt-2 text-[13px] leading-[18px] text-sub">
          <CopyId id={done.txIds.at(-1)!} label="Signed" />
        </p>
      ) : null}
      <TrayTrigger
        tray={tray}
        radius={28}
        disabled={!ok}
        surfaceClassName={ok ? "bg-primary group-hover:bg-primary-hi" : "bg-tile-hi"}
        className={ok ? "pill w-full text-on-primary" : "pill w-full text-sub"}
      >
        <TextMorph>{label}</TextMorph>
      </TrayTrigger>
      <SignTray
        tray={tray}
        reviewTitle={buy ? "Review buy" : "Review sale"}
        illustration={buy ? "deposit" : "withdraw"}
        reviewNote={
          quote
            ? `About ${quote.expectedOut} ${quote.outUnit} at today's SaucerSwap price. If the price moves more than ${quote.slippageBps / 100}% before it lands, you get at least ${quote.minOut} ${quote.outUnit}, or the trade reverts and nothing changes.`
            : "Alter quotes the SaucerSwap price before you sign."
        }
        plan={async () => {
          const res = await api<{ calls: Call[]; quote: TradeQuote }>("/trade/prepare", "POST", { side: block.side, tokenId: block.tokenId, amount: shown });
          setQuote(res.quote);
          return res.calls;
        }}
        commit={async (txIds) => {
          await api("/wallet/refresh", "POST");
          await vault.refresh();
          setText("");
          update((b) => ({ ...b, done: { txIds, amount: shown } }));
        }}
        done={
          buy
            ? { title: "Bought", text: `You bought ${block.tokenSymbol} with ${shown} HBAR.`, toast: `Bought ${block.tokenSymbol} with ${shown} HBAR.` }
            : { title: "Sold", text: `You sold ${shown} ${block.tokenSymbol} for HBAR.`, toast: `Sold ${shown} ${block.tokenSymbol}.` }
        }
      />
    </article>
  );
}
