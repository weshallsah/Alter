"use client";

import { useEffect, useState } from "react";
import { DecisionTradeRow, TokenMark } from "@/components/dashboard/rows";
import { Chip, Money } from "@/components/dashboard/tile";
import { DepositTray, RestoreAgentTray, RevokeTray, WithdrawTray } from "@/components/dashboard/vault-trays";
import { CopyId } from "@/components/tx";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client";
import { cx } from "@/lib/cx";
import { usdOf } from "@/lib/money";
import type { DecisionRow } from "@/lib/types";
import { useUsdRate } from "@/lib/usd";
import { ethBig, ethText } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { PauseButton } from "../../charter/charter-place";
import { Fact } from "./bits";
import { tradingWord } from "./model";
import { SetupFallback } from "./setup-fallback";

/** Your vault in the chat: balance, tokens, limits and today's spend, the last trades, and every control the Dashboard has for it. */
export function VaultBlock({ id }: { id: string }) {
  const vault = useVaultState();
  const rate = useUsdRate();
  const [decisions, setDecisions] = useState<DecisionRow[] | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  useEffect(() => {
    if (!vault.hasVault) return;
    api<{ decisions: DecisionRow[] }>("/decisions?limit=4").then(
      (r) => setDecisions(r.decisions.slice(0, 4)),
      () => setDecisions([]),
    );
  }, [vault.hasVault]);

  if ((vault.checked && !vault.hasVault) || settingUp) return <SetupFallback id={id} reason="vault" onOpenChange={setSettingUp} />;
  const view = vault.view;
  if (!view) {
    return vault.viewError ? (
      <article className="tile p-5 md:p-5" data-testid="chat-vault">
        <p className="text-[15px] text-sub">Your vault could not be read just now. {vault.viewError}</p>
      </article>
    ) : (
      <Skeleton height={420} radius={28} />
    );
  }
  const word = tradingWord(view);

  return (
    <article className="tile p-5 md:p-5" aria-label="Your vault" data-testid="chat-vault">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[17px] leading-6 font-medium tracking-[-0.01em] text-ink">Your vault</p>
          <p className="text-[13px] leading-[18px] text-sub">
            <CopyId id={view.vaultId} />
          </p>
        </div>
        <Chip>
          <span aria-hidden="true" className={cx("size-2 rounded-full", word === "Live" ? "bg-allow" : "bg-sub")} />
          {word}
        </Chip>
      </div>
      <Money className="mt-4" size={40} usd={usdOf(view.balanceEth, rate)} hero={`${ethBig(view.balanceEth)} ETH`} sub="in your vault" eth={`${ethBig(view.balanceEth)} ETH`} />
      {view.tokens.filter((t) => t.amount > 0).length ? (
        <ul className="mt-4 flex flex-col gap-3">
          {view.tokens
            .filter((t) => t.amount > 0)
            .map((t) => (
              <li key={t.tokenId} className="flex items-center gap-3">
                <TokenMark symbol={t.symbol} tokenId={t.tokenId} size={32} />
                <p className="min-w-0 flex-1 text-[15px] leading-5 font-medium text-ink">{t.symbol}</p>
                <p className="text-[15px] leading-5 text-sub tabular-nums">{ethBig(t.amount)}</p>
              </li>
            ))}
        </ul>
      ) : null}
      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3">
        <Fact label="Per trade" value={`${ethText(view.perTradeLimit)} ETH`} />
        <Fact label="Per day" value={`${ethText(view.dailyCap)} ETH`} />
        <Fact label="Spent today" value={`${ethText(view.spentToday)} ETH`} />
        <Fact label="Left today" value={`${ethText(view.remainingToday)} ETH`} />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <DepositTray view={view} />
        <WithdrawTray view={view} />
      </div>

      <p className="mt-6 text-[15px] leading-5 font-medium text-ink">Recent trades</p>
      {decisions === null ? (
        <Skeleton className="mt-3" height={96} radius={16} />
      ) : decisions.length === 0 ? (
        <p className="mt-2 text-[14px] leading-[1.4] text-sub">No trades yet. When a card fires, what Alter did shows up here.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-4">
          {decisions.map((d) => (
            <li key={d.id}>
              <DecisionTradeRow d={d} rate={rate} link={false} />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 flex flex-col gap-2">
        <PauseButton view={view} />
        <RevokeTray agentSet={view.agent !== null} />
        <RestoreAgentTray agentSet={view.agent !== null} />
      </div>
    </article>
  );
}
