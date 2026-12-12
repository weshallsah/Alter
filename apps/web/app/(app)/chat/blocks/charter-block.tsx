"use client";

import { useCallback, useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import type { Charter } from "@/lib/types";
import { ethText } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { AmountEditor, CharterEdit, charterWords, SlippageEditor, TokenEditor, useStockNames } from "../../charter/charter-place";
import { BlockHead, Fact } from "./bits";
import { SetupFallback } from "./setup-fallback";

/** Your Charter in the chat: each part with the same pencil, review and signature as the Charter place. */
export function CharterBlock({
  id,
  propose,
  onSaved,
}: {
  id: string;
  /** A fix the coach proposed: the matching field opens with it filled in. */
  propose?: { dailyCapEth?: number; allowTokenId?: string };
  onSaved?: () => void;
}) {
  const vault = useVaultState();
  const [charter, setCharter] = useState<Charter | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const { symbols, demo } = useStockNames(vault.view);
  const load = useCallback(async () => {
    try {
      setCharter((await api<{ charter: Charter | null }>("/charter")).charter);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    if (vault.hasVault) void load();
  }, [vault.hasVault, load]);

  if ((vault.checked && !vault.hasVault) || settingUp) return <SetupFallback id={id} reason="charter" onOpenChange={setSettingUp} />;
  if (charter === undefined) {
    return error ? (
      <article className="tile p-5 md:p-5" data-testid="chat-charter">
        <BlockHead art="error" title="Your Charter could not be read just now" sub={error} />
      </article>
    ) : (
      <Skeleton height={360} radius={28} />
    );
  }
  if (charter === null) return <SetupFallback id={id} reason="charter" onOpenChange={setSettingUp} />;

  const view = vault.view;
  const names = (ids: string[]) => (ids.length ? ids.map((t) => symbols.get(t) ?? t).join(", ") : "None");
  const start = (label: string) =>
    label === "Daily cap" && propose?.dailyCapEth !== undefined
      ? { dailyCapAmount: propose.dailyCapEth }
      : label === "Allowed stocks" && propose?.allowTokenId && !charter.allowedTokens.some((t) => t.toLowerCase() === propose.allowTokenId!.toLowerCase())
        ? { allowedTokens: [...charter.allowedTokens, propose.allowTokenId], bannedTokens: charter.bannedTokens.filter((t) => t.toLowerCase() !== propose.allowTokenId!.toLowerCase()) }
        : undefined;
  const edit = (label: string, editor: Parameters<typeof CharterEdit>[0]["editor"]) => (
    <CharterEdit label={label} charter={charter} reload={load} editor={editor} start={start(label)} onSaved={onSaved} />
  );

  return (
    <article className="tile p-5 md:p-5" aria-label="Your Charter" data-testid="chat-charter">
      <BlockHead art="charter" title="Your Charter" sub="Each change is signed in your wallet" />
      <div className="mt-5 flex flex-col gap-3">
        <Fact
          label="Per-trade limit"
          value={`${ethText(charter.maxTradeAmount)} ETH`}
          action={edit("Per-trade limit", (d) => <AmountEditor draft={d} field="maxTradeAmount" label="Per-trade limit" />)}
        />
        <Fact label="Daily cap" value={`${ethText(charter.dailyCapAmount)} ETH`} action={edit("Daily cap", (d) => <AmountEditor draft={d} field="dailyCapAmount" label="Daily cap" />)} />
        <Fact
          label="Allowed stocks"
          value={names(charter.allowedTokens)}
          action={edit("Allowed stocks", (d) => <TokenEditor draft={d} field="allowedTokens" other="bannedTokens" symbols={symbols} suggest={demo} />)}
        />
        <Fact
          label="Banned stocks"
          value={names(charter.bannedTokens)}
          action={edit("Banned stocks", (d) => <TokenEditor draft={d} field="bannedTokens" other="allowedTokens" symbols={symbols} suggest={demo} />)}
        />
        <Fact label="Max slippage" value={`${charter.maxSlippageBps / 100}%`} action={edit("Max slippage", (d) => <SlippageEditor draft={d} />)} />
      </div>
      <p className="mt-5 text-[15px] leading-[1.45] tracking-[-0.01em] text-pretty text-ink">{charterWords(charter, symbols)}</p>
      {view && (view.perTradeLimit !== charter.maxTradeAmount || view.dailyCap !== charter.dailyCapAmount) ? (
        <p className="mt-2 text-[13px] leading-[1.4] text-sub">
          Your vault enforces {ethText(view.perTradeLimit)} ETH per trade and {ethText(view.dailyCap)} ETH a day.
        </p>
      ) : null}
    </article>
  );
}
