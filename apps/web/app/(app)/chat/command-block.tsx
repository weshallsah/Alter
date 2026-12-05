"use client";

import { useEffect, useRef, useState } from "react";
import { Art } from "@/components/art";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { api } from "@/lib/client";
import { hashscanTx, useWallet } from "@/lib/wallet";
import { CallReview } from "./call-review";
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

/** A change Alter prepared: one row in the answer, a review tray with the exact values, then your wallet signs. */
export function CommandBlock({ command, done, onDone }: { command: Command; done?: { txIds: string[] }; onDone: (txIds: string[]) => void }) {
  const n = command.calls.length;
  const note = n ? (n === 1 ? "Your wallet signs one call" : `Your wallet signs ${n} calls`) : "No signature needed";
  return (
    <div className="flex items-center gap-4 rounded-[18px] bg-field py-3 pr-3 pl-4">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-5 font-medium tracking-[-0.01em] text-ink">{command.summary}</p>
        <p className="mt-0.5 text-[13px] leading-[18px] text-sub">
          {done ? (
            done.txIds.length ? (
              <a href={hashscanTx(done.txIds.at(-1)!)} target="_blank" rel="noreferrer" className="more">
                Signed · View <span aria-hidden="true">›</span>
              </a>
            ) : (
              "Confirmed, nothing signed"
            )
          ) : (
            note
          )}
        </p>
      </div>
      <CommandTray command={command} done={done} onDone={onDone} />
    </div>
  );
}

function CommandTray({ command, done, onDone }: { command: Command; done?: { txIds: string[] }; onDone: (txIds: string[]) => void }) {
  const tray = useTray();
  const wallet = useWallet();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signed, setSigned] = useState<string[]>([]);
  const run = useRef(0);

  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      setBusy(false);
      setError(null);
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open]);

  const calls = command.calls;
  const action = command.action;

  async function go() {
    const id = run.current;
    setBusy(true);
    setError(null);
    try {
      const txIds = [...signed];
      for (const call of calls.slice(txIds.length)) {
        const txId = await wallet.signCall(call);
        txIds.push(txId);
        setSigned([...txIds]);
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
      setStep(1);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    } finally {
      if (id === run.current) setBusy(false);
    }
  }

  const signingLabel = calls.length > 1 ? `Signing ${Math.min(signed.length + 1, calls.length)} of ${calls.length}` : "Waiting for wallet";
  const primaryLabel = calls.length ? (signed.length ? "Sign the rest" : "Sign in wallet") : (ACTION_LABEL[command.kind]?.verb ?? "Confirm");
  const shownTx = done?.txIds ?? signed;

  const steps: TrayStep[] = [
    {
      key: "review",
      title: command.summary,
      content: (
        <div className="flex flex-col gap-2 pb-1">
          {calls.length ? (
            <>
              <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">
                {calls.length === 1 ? "Your wallet signs exactly this:" : `Your wallet signs these ${calls.length} calls, one after another:`}
              </p>
              {calls.map((c, i) => (
                <CallReview key={i} call={c} index={i} total={calls.length} />
              ))}
            </>
          ) : (
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">This changes the card in Alter only. Nothing is signed and no funds move.</p>
          )}
        </div>
      ),
      primary: busy ? { label: calls.length ? signingLabel : "Saving", disabled: true } : { label: primaryLabel, onClick: go },
    },
    {
      key: "done",
      title: calls.length ? "Signed" : "Done",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <Art name="seal" height={72} className="flex-none" />
          <div className="min-w-0">
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">{DONE_WORDS[command.kind] ?? "Done."}</p>
            {shownTx.map((tx) => (
              <a key={tx} href={hashscanTx(tx)} target="_blank" rel="noreferrer" className="more mt-1 block text-[13px]">
                View on HashScan <span aria-hidden="true">›</span>
              </a>
            ))}
          </div>
        </div>
      ),
      primary: { label: "Done", onClick: tray.close },
    },
  ];

  return (
    <>
      <TrayTrigger
        tray={tray}
        surfaceClassName={done ? "bg-chip" : "bg-accent group-hover:bg-accent-hi"}
        className={done ? "btn btn-sm flex-none text-sub" : "btn btn-sm flex-none text-on-accent"}
        disabled={Boolean(done)}
        aria-label={done ? `${command.summary}: done` : `Review: ${command.summary}`}
      >
        <TextMorph>{done ? (calls.length ? "Signed" : "Done") : "Review"}</TextMorph>
      </TrayTrigger>
      <Tray tray={tray} steps={steps} step={step} onBack={tray.close} error={error} />
    </>
  );
}
