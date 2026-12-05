"use client";

import { Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { summarize, TxError, TxReview, TxSending, TxSuccess, TxWaiting, useTxMachine, type TxPhase } from "@/components/tx";
import { Illustration, type IllustrationName } from "@/components/illustration";
import { api } from "@/lib/client";
import { usdOf } from "@/lib/money";
import { useUsdRate } from "@/lib/usd";
import { hashscanTx, useWallet } from "@/lib/wallet";
import type { Command } from "./chat-lib";

const ACTION_LABEL: Record<string, { verb: string; done: string }> = {
  pause_card: { verb: "Pause card", done: "Card paused" },
  arm_card: { verb: "Arm card", done: "Card armed" },
};

const DONE_WORDS: Record<string, string> = {
  pause_agent: "Your vault is paused. The agent cannot trade until you resume it.",
  resume_agent: "Your vault is running again.",
  set_limits: "Your new limits are on chain and in your Charter.",
  allow_token: "Your vault allows the token now.",
  disallow_token: "Your vault no longer allows the token.",
  withdraw: "The HBAR is on its way to your account.",
  deposit: "The HBAR is in your vault.",
  pause_card: "The card is paused.",
  arm_card: "The card is armed.",
};

const ART: Record<string, IllustrationName> = {
  deposit: "deposit",
  withdraw: "withdraw",
  set_limits: "charter",
  allow_token: "charter",
  disallow_token: "charter",
  pause_agent: "revoke-key",
  resume_agent: "revoke-key",
  pause_card: "card-armed",
  arm_card: "card-armed",
};

/** A change Alter prepared, as a tile: what it does, what it costs and how many signatures, then a review your wallet signs. */
export function CommandBlock({ command, done, onDone }: { command: Command; done?: { txIds: string[] }; onDone: (txIds: string[]) => void }) {
  const rate = useUsdRate();
  const n = command.calls.length;
  const sum = summarize(command.calls);
  const hbar = sum.spend?.hbar ?? sum.get?.hbar ?? null;
  const usd = hbar !== null ? usdOf(hbar, rate) : null;
  const signs = n ? (n === 1 ? "your wallet signs once" : `your wallet signs ${n} times`) : "nothing to sign";
  const line = [usd, usd ? signs : signs.charAt(0).toUpperCase() + signs.slice(1)].filter(Boolean).join(" · ");
  return (
    <div className="tile flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <Illustration name={ART[command.kind] ?? "ask"} size={56} className="flex-none" />
        <div className="min-w-0">
          <p className="text-[17px] leading-6 font-medium tracking-[-0.01em] text-ink">{command.summary}</p>
          <p className="mt-0.5 text-[14px] leading-5 text-sub tabular-nums">
            {done ? (
              done.txIds.length ? (
                <a href={hashscanTx(done.txIds.at(-1)!)} target="_blank" rel="noreferrer" className="more">
                  Signed · View <span aria-hidden="true">›</span>
                </a>
              ) : (
                "Confirmed, nothing signed"
              )
            ) : (
              line
            )}
          </p>
        </div>
      </div>
      <CommandTray command={command} done={done} onDone={onDone} />
    </div>
  );
}

function CommandTray({ command, done, onDone }: { command: Command; done?: { txIds: string[] }; onDone: (txIds: string[]) => void }) {
  const tray = useTray();
  const wallet = useWallet();
  const toast = useToast();
  const tx = useTxMachine();
  const [signed, setSigned] = useState<string[]>([]);
  const run = useRef(0);

  const resetTx = tx.reset;
  const phase = tx.phase;
  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      if (phase !== "success") resetTx();
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open, phase, resetTx]);

  const calls = command.calls;
  const action = command.action;

  /** Signs only the calls not yet signed, then confirms with Alter. */
  async function go() {
    const id = run.current;
    try {
      const txIds = [...signed];
      if (txIds.length >= calls.length) tx.send();
      for (const call of calls.slice(txIds.length)) {
        tx.sign(txIds.length + 1, calls.length);
        const txId = await wallet.signCall(call);
        txIds.push(txId);
        setSigned([...txIds]);
        tx.signed(txId);
        toast({ title: call.label, view: { href: hashscanTx(txId) } });
      }
      if (txIds.length) await api("/wallet/refresh", "POST").catch(() => {});
      if (command.confirm) await api(command.confirm.path, "POST", { ...command.confirm.body, txIds });
      if (action) {
        await api(action.path, action.method, action.body);
        toast({ title: ACTION_LABEL[command.kind]?.done ?? "Done" });
      }
      if (id !== run.current) return;
      onDone(txIds);
      tx.succeed();
    } catch (err) {
      if (id === run.current) tx.fail(err);
    }
  }

  const primaryLabel = calls.length ? (signed.length ? "Sign the rest" : "Sign in wallet") : (ACTION_LABEL[command.kind]?.verb ?? "Confirm");
  const shownTx = done?.txIds ?? signed;
  const sum = summarize(calls);
  const partial = signed.length > 0 && signed.length < calls.length;

  const steps: Record<TxPhase, TrayStep> = {
    review: {
      key: "review",
      title: command.summary,
      illustration: command.kind === "deposit" ? "deposit" : command.kind === "withdraw" ? "withdraw" : command.kind === "set_limits" ? "charter" : undefined,
      content: calls.length ? (
        <TxReview
          calls={calls}
          payer={wallet.me?.accountId ?? null}
          txIds={signed}
          note={calls.length === 1 ? "Your wallet signs exactly this." : `Your wallet signs these ${calls.length} calls, one after another.`}
        />
      ) : (
        <p className="text-[15px] leading-[1.4] text-[var(--tx-sub)]">This changes the card in Alter only. Nothing is signed and no funds move.</p>
      ),
      primary: { label: primaryLabel, onClick: () => void go(), icon: calls.length ? <WalletIcon weight="bold" /> : undefined },
    },
    waiting: { key: "waiting", title: command.summary, content: <TxWaiting step={tx.step} total={tx.total} /> },
    sending: { key: "sending", title: command.summary, content: <TxSending text={calls.length ? undefined : "Saving your change."} /> },
    error: {
      key: "error",
      title: command.summary,
      content: (
        <TxError
          reason={tx.error ?? "Something went wrong."}
          txId={tx.failedTx}
          note={partial ? `${signed.length} of ${calls.length} signed. Try again asks only for the rest.` : undefined}
        />
      ),
      primary: { label: "Try again", onClick: () => void go() },
    },
    success: {
      key: "success",
      title: calls.length ? "Signed" : "Done",
      content: <TxSuccess text={DONE_WORDS[command.kind] ?? "Done."} hbar={sum.spend?.hbar ?? sum.get?.hbar ?? null} txIds={shownTx} />,
      primary: { label: "Done", onClick: tray.close },
    },
  };
  const order: TxPhase[] = ["review", "waiting", "sending", "error", "success"];

  return (
    <>
      <TrayTrigger
        tray={tray}
        radius={999}
        surfaceClassName={done ? "bg-tile-hi" : "bg-primary group-hover:bg-primary-hi"}
        className={done ? "pill h-12 flex-none px-6 text-sub" : "pill h-12 flex-none px-6 text-on-primary"}
        disabled={Boolean(done)}
        aria-label={done ? `${command.summary}: done` : `Review: ${command.summary}`}
      >
        <TextMorph>{done ? (calls.length ? "Signed" : "Done") : "Review"}</TextMorph>
      </TrayTrigger>
      <Tray tray={tray} steps={order.map((k) => steps[k])} step={order.indexOf(tx.phase)} onBack={tx.phase === "error" ? tx.review : undefined} locked={tx.phase === "sending"} />
    </>
  );
}
