"use client";

import { useEffect, useRef, useState } from "react";
import { NumberField } from "@/components/habits/edit-tray";
import { SignTray } from "@/components/sign-tray";
import { TextMorph, TrayTrigger, useTray } from "@/components/tray";
import { useToast } from "@/components/toast";
import { CopyId } from "@/components/tx";
import { api } from "@/lib/client";
import type { Call } from "@/lib/types";
import { ethText, txUrl } from "@/lib/vault-calls";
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
  if (held !== null && Number(t) > held) return { error: `The vault holds ${ethText(held)} ${unit}.` };
  return { amount: t };
}

/** Whether the agent may send the trade for the owner, as POST /trade/prepare answers; else why the owner signs. */
export type AgentPath = { can: true } | { can: false; reason: string };

/** A trade handed to the agent (POST /trade/orders), as the api shows it. */
export interface ChatOrder {
  id: string;
  status: "pending" | "sending" | "done" | "failed" | "unknown";
  txId: string | null;
  error: string | null;
}

const ORDER_POLL_MS = 1500;
/** The worker drops an order it has not reached in 2 minutes; a sent one can take longer to confirm. */
const ORDER_WATCH_MS = 6 * 60_000;

/** What the block says while the agent works on an order, or null when it is finished. */
export function orderWords(o: ChatOrder | null): string | null {
  if (!o) return null;
  if (o.status === "pending") return "Handed to the agent. It trades within a few seconds.";
  if (o.status === "sending") return "The agent is sending the trade.";
  if (o.status === "unknown") return "Sent. Waiting for Base Sepolia to confirm it.";
  return null;
}

/**
 * Buy or sell a token now, from the owner's vault. When the vault's own limits allow it (not paused, the
 * agent's key set, within the per-trade limit and today's cap), the agent sends the trade with its key after
 * one tap: no wallet signature. Otherwise the block says why and the owner signs one ownerSwap or ownerSell
 * in their own wallet. Either way the api quotes the price and sets the minimum the trade must return, so a
 * price that moves too far reverts it instead of filling it.
 */
export function TradeBlock({ block, update }: { block: Trade; update: Update<Trade> }) {
  const vault = useVaultState();
  const tray = useTray();
  const toast = useToast();
  const buy = block.side === "buy";
  const unit = buy ? "ETH" : block.tokenSymbol;
  const [text, setText] = useState(block.amount ? String(block.amount) : "");
  const [quote, setQuote] = useState<TradeQuote | null>(null);
  const view = vault.view;
  const held = view ? (buy ? view.balanceEth : (view.tokens.find((t) => t.tokenId === block.tokenId)?.amount ?? 0)) : null;
  const read = readTradeAmount(text, held, unit);
  const ok = read !== null && !("error" in read);
  const amount = ok ? read.amount : "";
  // Frozen when the tray opens, so the review stays the trade that was offered.
  const [shown, setShown] = useState("");
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) {
      setQuote(null);
      setShown(amount);
    }
  }

  // Which path this amount takes: asked of the api a moment after the owner stops typing.
  const [path, setPath] = useState<{ amount: string; agent: AgentPath; quote: TradeQuote } | null>(null);
  const [order, setOrder] = useState<ChatOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [recheck, setRecheck] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!amount || busy) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<{ quote: TradeQuote; agent: AgentPath }>("/trade/prepare", "POST", { side: block.side, tokenId: block.tokenId, amount })
        .then((res) => {
          // An api from before the agent path answers without `agent`: the owner signs, as before.
          if (!stale) setPath(res.agent ? { amount, agent: res.agent, quote: res.quote } : null);
        })
        // The sign path shows the same error when the owner opens it.
        .catch(() => {
          if (!stale) setPath(null);
        });
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [amount, busy, block.side, block.tokenId, recheck]);
  const current = path && path.amount === amount ? path : null;
  const byAgent = current?.agent.can === true;

  async function confirm() {
    if (!current || busy) return;
    const sent = current.amount;
    setBusy(true);
    setProblem("");
    try {
      let o = (await api<{ order: ChatOrder }>("/trade/orders", "POST", { side: block.side, tokenId: block.tokenId, amount: sent })).order;
      const until = Date.now() + ORDER_WATCH_MS;
      while (alive.current) {
        setOrder(o);
        if (o.status === "done" || o.status === "failed") break;
        if (Date.now() > until) throw new Error("This is taking longer than usual. Check your vault in a minute before trying again.");
        await new Promise((r) => setTimeout(r, ORDER_POLL_MS));
        o = (await api<{ order: ChatOrder }>(`/trade/orders/${o.id}`)).order;
      }
      if (!alive.current) return;
      if (o.status === "failed") throw new Error(o.error ?? "The trade did not go through. Nothing was traded.");
      await api("/wallet/refresh", "POST").catch(() => undefined);
      await vault.refresh();
      setText("");
      update((b) => ({ ...b, done: { txIds: o.txId ? [o.txId] : [], amount: sent, by: "agent" } }));
      toast({ title: buy ? `Alter bought ${block.tokenSymbol} with ${sent} ETH.` : `Alter sold ${sent} ${block.tokenSymbol}.`, view: o.txId ? { href: txUrl(o.txId) } : undefined });
    } catch (err) {
      if (!alive.current) return;
      setProblem(err instanceof Error ? err.message : String(err));
      // Limits may have changed: ask again which path this amount takes.
      setRecheck((n) => n + 1);
    } finally {
      if (alive.current) {
        setOrder(null);
        setBusy(false);
      }
    }
  }

  const title = buy ? `Buy ${block.tokenSymbol}` : `Sell ${block.tokenSymbol}`;
  const sub = held === null ? "From your vault" : `Your vault holds ${ethText(held)} ${unit}`;
  const label = ok ? (buy ? `Buy ${block.tokenSymbol} with ${read.amount} ETH` : `Sell ${read.amount} ${block.tokenSymbol}`) : title;
  const done = block.done;
  const working = orderWords(order);
  const note = working
    ? working
    : current
      ? current.agent.can
        ? `Alter's agent makes this trade from your vault: one tap, no wallet signature. About ${current.quote.expectedOut} ${current.quote.outUnit}, and at least ${current.quote.minOut} ${current.quote.outUnit} or nothing changes.`
        : current.agent.reason
      : "Alter checks the price and your vault's limits before anything trades.";

  return (
    <article className="tile flex flex-col gap-4 p-5 md:p-5" aria-label={title} data-testid="chat-trade">
      <BlockHead art={buy ? "deposit" : "withdraw"} title={title} sub={sub} />
      <div>
        <NumberField label={buy ? "ETH to spend" : `${block.tokenSymbol} to sell`} unit={unit} value={text} onChange={setText} name="trade-amount" />
        <p aria-live="polite" className="min-h-[22px] px-1 pt-1.5 text-[13px] leading-[18px] text-refuse" data-testid="chat-trade-problem">
          {read && "error" in read ? read.error : problem}
        </p>
        <p aria-live="polite" className="px-1 text-[13px] leading-[18px] text-sub" data-testid="chat-trade-note">
          {note}
        </p>
      </div>
      {done?.txIds.length ? (
        <p className="-mt-2 text-[13px] leading-[18px] text-sub">
          <CopyId id={done.txIds.at(-1)!} label={done.by === "agent" ? "Traded by Alter" : "Signed"} />
        </p>
      ) : null}
      {byAgent ? (
        <button type="button" className="pill pill-primary w-full" disabled={busy} onClick={() => void confirm()} data-testid="chat-trade-confirm">
          <TextMorph>{busy ? "Trading" : `Confirm: ${label.charAt(0).toLowerCase()}${label.slice(1)}`}</TextMorph>
        </button>
      ) : (
        <TrayTrigger
          tray={tray}
          radius={28}
          disabled={!ok}
          surfaceClassName={ok ? "bg-primary group-hover:bg-primary-hi" : "bg-tile-hi"}
          className={ok ? "pill w-full text-on-primary" : "pill w-full text-sub"}
        >
          <TextMorph>{label}</TextMorph>
        </TrayTrigger>
      )}
      <SignTray
        tray={tray}
        reviewTitle={buy ? "Review buy" : "Review sale"}
        illustration={buy ? "deposit" : "withdraw"}
        notes={quote ? (buy ? { token: block.tokenSymbol, minOut: `${quote.minOut} ${quote.outUnit}` } : { token: block.tokenSymbol, sold: `${shown} ${block.tokenSymbol}`, minOut: `${quote.minOut} ${quote.outUnit}` }) : undefined}
        reviewNote={
          quote
            ? `About ${quote.expectedOut} ${quote.outUnit} at today's Uniswap price. If the price moves more than ${quote.slippageBps / 100}% before it lands, you get at least ${quote.minOut} ${quote.outUnit}, or the trade reverts and nothing changes.`
            : "Alter quotes the Uniswap price before you sign."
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
            ? { title: "Bought", text: `You bought ${block.tokenSymbol} with ${shown} ETH.`, toast: `Bought ${block.tokenSymbol} with ${shown} ETH.` }
            : { title: "Sold", text: `You sold ${shown} ${block.tokenSymbol} for ETH.`, toast: `Sold ${shown} ${block.tokenSymbol}.` }
        }
      />
    </article>
  );
}
