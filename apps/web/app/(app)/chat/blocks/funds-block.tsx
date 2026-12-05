"use client";

import { useCallback, useState } from "react";
import { VaultSetupTray } from "@/components/arm/vault-setup-tray";
import { NumberField } from "@/components/habits/edit-tray";
import { SignTray } from "@/components/sign-tray";
import { TextMorph, TrayTrigger, useTray } from "@/components/tray";
import { CopyId } from "@/components/tx";
import { api } from "@/lib/client";
import { depositCall, hbarText, withdrawCall } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import type { Block, SetupReason } from "../chat-lib";
import { BlockHead, type Update } from "./bits";
import { readAmount } from "./model";

type Funds = Extract<Block, { type: "funds" }>;
type Setup = Extract<Block, { type: "vault_setup" }>;

const SETUP_LEAD: Record<SetupReason, string> = {
  deposit: "Your HBAR goes into a vault: a contract you own that the agent trades from.",
  limits: "Limits live in your vault: a contract you own that holds the HBAR the agent trades with.",
  token: "Tokens are allowed in your vault: a contract you own that holds the HBAR the agent trades with.",
  charter: "Your Charter is written with your vault: a contract you own that holds the HBAR the agent trades with.",
  vault: "A vault is a contract you own that holds the HBAR the agent trades with.",
};

/**
 * Deposit or withdraw with the amount right in the chat. With no vault yet, the same block sets it up first
 * (limits, deploy, then the deposit) in one tray: a deposit never waits on a prerequisite.
 */
export function FundsBlock({ block, update, onSetupOpen }: { block: Funds | Setup; update: Update<Funds | Setup>; onSetupOpen?: (open: boolean) => void }) {
  const wallet = useWallet();
  const vault = useVaultState();
  const setup = block.type === "vault_setup";
  const direction = block.type === "funds" ? block.direction : "deposit";
  const [text, setText] = useState(block.amount ? String(block.amount) : "");
  // The setup tray stays while it is open: the vault it deploys must not swap it for the deposit mid-flow.
  const [setupOpen, setSetupOpen] = useState(false);
  const onOpenChange = useCallback(
    (open: boolean) => {
      setSetupOpen(open);
      onSetupOpen?.(open);
    },
    [onSetupOpen],
  );
  const vaultId = wallet.me?.vault?.contractId ?? null;
  const view = vault.view;
  const balance = view ? view.balanceHbar : null;
  const amount = readAmount(text, direction === "withdraw" ? balance : null);
  const ok = amount !== null && !("error" in amount);

  if (!vaultId && direction === "withdraw" && !setupOpen) {
    return (
      <article className="tile p-5 md:p-5" data-testid="chat-funds">
        <BlockHead art="withdraw" title="Withdraw HBAR" sub="There is no vault yet, so nothing to withdraw." />
      </article>
    );
  }

  const settingUp = !vaultId || setupOpen;
  const title = settingUp ? "Set up your vault" : direction === "deposit" ? "Deposit HBAR" : "Withdraw HBAR";
  const sub = settingUp
    ? setup && block.reason !== "deposit"
      ? "Limits and the deploy, in one go. A deposit is optional."
      : "Limits, the deploy, then your deposit, in one go."
    : balance !== null
      ? `Your vault holds ${hbarText(balance)} HBAR`
      : direction === "deposit"
        ? "From your account into your vault"
        : "From your vault back to your account";
  const done = block.done;

  return (
    <article className="tile flex flex-col gap-4 p-5 md:p-5" aria-label={title} data-testid={settingUp ? "chat-vault-setup" : "chat-funds"}>
      <BlockHead art={settingUp ? "no-vault" : direction} title={title} sub={sub} />
      <div>
        <NumberField label={settingUp ? "Then deposit" : direction === "deposit" ? "Amount to deposit" : "Amount to withdraw"} unit="HBAR" value={text} onChange={setText} name="amount" />
        <p aria-live="polite" className="min-h-[22px] px-1 pt-1.5 text-[13px] leading-[18px] text-refuse">
          {amount && "error" in amount ? amount.error : ""}
        </p>
        {direction === "withdraw" && balance ? (
          <button type="button" className="more -mt-1 rounded px-1 text-[14px]" onClick={() => setText(hbarText(balance))}>
            Withdraw all <span aria-hidden="true">›</span>
          </button>
        ) : null}
      </div>
      {done?.txIds.length ? (
        <p className="-mt-2 text-[13px] leading-[18px] text-sub">
          <CopyId id={done.txIds.at(-1)!} label="Signed" />
        </p>
      ) : null}
      {settingUp ? (
        <VaultSetupTray
          amount={ok ? amount.hbar : ""}
          perTrade={setup ? block.perTrade : null}
          daily={setup ? block.daily : null}
          lead={SETUP_LEAD[setup ? block.reason : "deposit"]}
          disabled={amount !== null && !ok}
          onDone={(txIds) => update((b) => ({ ...b, done: { txIds, amount: ok ? amount.hbar : "0" } }))}
          onOpenChange={onOpenChange}
        />
      ) : (
        <FundsTray
          direction={direction}
          vaultId={vaultId ?? ""}
          amount={ok ? amount.hbar : null}
          all={direction === "withdraw" && ok && balance !== null && amount.value >= balance}
          onDone={(txIds, hbar) => {
            setText("");
            update((b) => ({ ...b, done: { txIds, amount: hbar } }));
          }}
        />
      )}
    </article>
  );
}

/** The pill and the review it opens: exactly the deposit or withdraw call the Dashboard's trays sign. */
function FundsTray({
  direction,
  vaultId,
  amount,
  all,
  onDone,
}: {
  direction: "deposit" | "withdraw";
  vaultId: string;
  amount: string | null;
  all: boolean;
  onDone: (txIds: string[], hbar: string) => void;
}) {
  const tray = useTray();
  const vault = useVaultState();
  // Frozen when the tray opens, so the review stays the call that was offered.
  const [shown, setShown] = useState(amount ?? "");
  const [wasOpen, setWasOpen] = useState(false);
  if (tray.open !== wasOpen) {
    setWasOpen(tray.open);
    if (tray.open) setShown(amount ?? "");
  }
  const deposit = direction === "deposit";
  const label = deposit ? (amount ? `Deposit ${amount} HBAR` : "Deposit") : amount ? `Withdraw ${amount} HBAR` : "Withdraw";
  return (
    <>
      <TrayTrigger
        tray={tray}
        radius={28}
        disabled={!amount}
        surfaceClassName={amount ? "bg-primary group-hover:bg-primary-hi" : "bg-tile-hi"}
        className={amount ? "pill w-full text-on-primary" : "pill w-full text-sub"}
      >
        <TextMorph>{label}</TextMorph>
      </TrayTrigger>
      <SignTray
        tray={tray}
        reviewTitle={deposit ? "Review deposit" : all ? "Withdraw everything" : "Review withdrawal"}
        illustration={deposit ? "deposit" : "withdraw"}
        danger={!deposit && all}
        reviewNote={
          deposit
            ? undefined
            : all
              ? "This empties your vault, so Alter can't trade until you deposit again. The amount is in tinybar: 1 HBAR is 100,000,000."
              : "The amount is in tinybar: 1 HBAR is 100,000,000."
        }
        plan={async () => [deposit ? depositCall(vaultId, shown) : withdrawCall(vaultId, shown)]}
        commit={async (txIds) => {
          await api("/wallet/refresh", "POST");
          await vault.refresh();
          onDone(txIds, shown);
        }}
        done={
          deposit
            ? { title: "Deposited", text: `${shown} HBAR is in your vault.`, toast: `Deposited ${shown} HBAR into your vault.` }
            : { title: "Withdrawn", text: `${shown} HBAR is back in your account.`, toast: `Withdrew ${shown} HBAR to your account.` }
        }
      />
    </>
  );
}
