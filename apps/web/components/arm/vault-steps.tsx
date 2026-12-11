"use client";

import type { ReactNode } from "react";
import { Disclaimers } from "@/components/disclaimers";
import { CopyId, TxError, TxReview, TxSending, TxSuccess, useInlineIds } from "@/components/tx";
import { cx } from "@/lib/cx";
import type { Vault } from "@/lib/types";
import type { Wallet } from "@/lib/wallet";
import { shortAddress } from "@/lib/address";
import { depositCall, parseAmount, parseLimits } from "./model";

// The new-vault steps (why a vault, limits, deploy, fund), shared by arming a first card and by the chat's vault setup.

export interface Limits {
  perTrade: string;
  daily: string;
}

export const roundUp = (n: number) => Math.ceil(n * 1e8) / 1e8;

/** Limits that fit a card of `size` ETH: one trade at the size, three a day. */
export const limitsFor = (size: number): Limits => ({ perTrade: String(size), daily: String(roundUp(size * 3)) });

/** Limits the owner asked for in words: both kept, or the missing one filled so the cap is never under the per-trade limit. */
export function setupLimits(perTrade: number | null, daily: number | null): Limits {
  if (perTrade && daily) return { perTrade: String(perTrade), daily: String(Math.max(daily, perTrade)) };
  if (perTrade) return { perTrade: String(perTrade), daily: String(roundUp(perTrade * 3)) };
  if (daily) return { perTrade: String(Math.min(0.001, daily)), daily: String(daily) };
  return limitsFor(0.001);
}

/** The owner's wallet deploys the vault with the typed limits and pays the fee; Alter's api then verifies and saves it. */
export async function deployVault(wallet: Pick<Wallet, "deployVault">, limits: Limits): Promise<Vault> {
  const parsed = parseLimits(limits.perTrade, limits.daily);
  if (!parsed.ok) throw new Error(parsed.error);
  return wallet.deployVault({ perTradeEth: limits.perTrade.trim(), dailyEth: limits.daily.trim() });
}

export function ExplainContent({ lead }: { lead: string }) {
  return (
    <div>
      <p className="text-[16px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">{lead}</p>
      <p className="mt-4 text-[14px] leading-[1.4] text-[var(--tx-sub)]">The agent cannot go past the limits you set in it. Your wallet deploys it and pays the small network fee.</p>
      <Disclaimers className="mt-4 text-[12px] leading-[16px] text-[var(--tx-sub)]" />
    </div>
  );
}

export function LimitsContent({ limits, setLimits, note }: { limits: Limits; setLimits: (fn: (l: Limits) => Limits) => void; note: string }) {
  return (
    <div className="flex flex-col gap-2">
      <AmountField label="Per trade, at most" value={limits.perTrade} onChange={(v) => setLimits((l) => ({ ...l, perTrade: v }))} name="perTrade" />
      <AmountField label="Per day, at most" value={limits.daily} onChange={(v) => setLimits((l) => ({ ...l, daily: v }))} name="daily" />
      <p className="min-h-[38px] pt-1 text-[13px] leading-[1.4] text-[var(--tx-sub)]">{note}</p>
    </div>
  );
}

export function DeployContent({ vault, busy, error, celebrate }: { vault: Vault | null; busy: boolean; error: string | null; celebrate: boolean }) {
  if (vault) {
    return (
      <TxSuccess title="Your vault is on Base Sepolia" illustration="vault-created" confetti={celebrate}>
        <span className="mt-3 block">
          <IdLink href={vault.url} id={vault.contractId} />
        </span>
      </TxSuccess>
    );
  }
  if (error && !busy) return <TxError reason={error} title="The vault wasn't deployed" />;
  return <TxSending text="Confirm the new vault in your wallet. It deploys with your limits on Base Sepolia, about 15 seconds." />;
}

export function FundContent({
  fund,
  setFund,
  vault,
  payer,
  fundTx,
  onSkip,
}: {
  fund: string;
  setFund: (v: string) => void;
  vault: Vault | null;
  payer: string | null;
  fundTx: string | null;
  onSkip: () => void;
}) {
  const call = vault ? depositCall(vault.contractId, parseAmount(fund || "0").ok ? fund : "0") : null;
  return (
    <div className="flex flex-col gap-4">
      <AmountField label="Deposit" value={fund} onChange={setFund} name="deposit" />
      {call ? <TxReview calls={[call]} payer={payer} txIds={fundTx ? [fundTx] : []} /> : null}
      <button type="button" className="tx-link self-start !text-[14px]" onClick={onSkip}>
        Skip for now
      </button>
    </div>
  );
}

export function Lead({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 pb-1">
      <span className="grid size-14 flex-none place-items-center rounded-full bg-[var(--tx-primary)] text-[var(--tx-on-primary)] [&>svg]:size-6" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 text-[16px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">{children}</div>
    </div>
  );
}

/** A contract ID: a Basescan link in the app, copyable text inside the chat. */
export function IdLink({ href, id, small }: { href: string; id: string; small?: boolean }) {
  const inline = useInlineIds();
  if (inline) return <CopyId id={id} className="text-[var(--tx-ink)]" />;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cx("font-mono text-[var(--tx-ink)] underline-offset-4 hover:underline", small ? "text-[13px]" : "text-[14px]")}>
      {shortAddress(id)}
    </a>
  );
}

export function AmountField({ label, value, onChange, name }: { label: string; value: string; onChange: (v: string) => void; name: string }) {
  return (
    <label className="flex h-[72px] items-center gap-3 rounded-[20px] bg-[var(--tx-tile)] px-5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--tx-ink)]">
      <span className="w-[112px] flex-none text-[13px] leading-[1.3] text-[var(--tx-sub)]">{label}</span>
      <input
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        className="tx-serif w-0 min-w-0 flex-1 bg-transparent text-right text-[32px] text-[var(--tx-ink)] outline-none placeholder:text-[var(--tx-sub)]"
      />
      <span className="flex-none text-[15px] text-[var(--tx-sub)]">ETH</span>
    </label>
  );
}
