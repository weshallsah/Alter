"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Art } from "@/components/art";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { api } from "@/lib/client";
import type { CreatedCard } from "@/lib/types";
import { hashscanTx, useWallet } from "@/lib/wallet";
import { CallReview } from "./call-review";
import { cardFigures, type CompiledCard } from "./chat-lib";

/** The card a chat-taught rule becomes: its sentence, its numbers and what Alter assumed. */
export function CardPreview({
  result,
  armed,
  onArmed,
}: {
  result: CompiledCard;
  armed?: { cardId: string; txIds: string[] };
  onArmed: (cardId: string, txIds: string[]) => void;
}) {
  const figures = cardFigures(result.card);
  return (
    <article className="rounded-[22px] bg-tray p-5 shadow-lift" aria-label={`Draft card: ${result.sentence}`}>
      <p className="text-[17px] leading-[1.4] tracking-[-0.015em] text-pretty text-ink">{result.sentence}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className="text-[13px] leading-4 text-grey">{f.label}</dt>
            <dd className="mt-1 text-[20px] leading-6 font-medium tracking-[-0.02em] text-ink tabular-nums">{f.value}</dd>
          </div>
        ))}
      </dl>
      {result.assumptions.length ? (
        <ul className="mt-4 flex flex-col gap-1 border-t border-hair pt-3">
          {result.assumptions.map((a) => (
            <li key={a} className="text-[13px] leading-[1.4] text-sub">
              {a}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-4 flex items-center justify-between gap-4">
        <p className="text-[13px] leading-[1.35] text-sub">{armed ? "Armed. The agent is watching it." : "Nothing is saved until you arm it."}</p>
        <ArmTray result={result} armed={armed} onArmed={onArmed} />
      </div>
    </article>
  );
}

const STEP = { confirm: 0, allow: 1, armed: 2 } as const;

/** Confirm → POST /cards → sign setTokenAllowed if the vault needs it → confirm → armed. */
function ArmTray({ result, armed, onArmed }: { result: CompiledCard; armed?: { cardId: string; txIds: string[] }; onArmed: (cardId: string, txIds: string[]) => void }) {
  const tray = useTray();
  const wallet = useWallet();
  const toast = useToast();
  const router = useRouter();
  const [step, setStep] = useState<number>(STEP.confirm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedCard | null>(null);
  const [signed, setSigned] = useState<string[]>([]);
  const run = useRef(0);

  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      setBusy(false);
      setError(null);
      if (step === STEP.armed) setStep(STEP.confirm);
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open, step]);

  const symbol = result.tokenSymbol;
  const hasVault = Boolean(wallet.me?.vault);

  async function arm() {
    const id = run.current;
    setBusy(true);
    setError(null);
    try {
      const made = created ?? (await api<CreatedCard>("/cards", "POST", { ...result.card, confirmed: true }));
      if (id !== run.current) return;
      setCreated(made);
      if (made.calls.length === 0) {
        onArmed(made.card.id, []);
        setStep(STEP.armed);
      } else setStep(STEP.allow);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    } finally {
      if (id === run.current) setBusy(false);
    }
  }

  async function signAndConfirm() {
    if (!created) return;
    const id = run.current;
    setBusy(true);
    setError(null);
    try {
      const txIds = [...signed];
      for (const call of created.calls.slice(txIds.length)) {
        const txId = await wallet.signCall(call);
        txIds.push(txId);
        setSigned([...txIds]);
        toast({ title: `Signed: ${call.label}`, view: { href: hashscanTx(txId) } });
      }
      await api(`/cards/${created.card.id}/confirm`, "POST", { txIds });
      if (id !== run.current) return;
      onArmed(created.card.id, txIds);
      setStep(STEP.armed);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    } finally {
      if (id === run.current) setBusy(false);
    }
  }

  const calls = created?.calls ?? [];
  const steps: TrayStep[] = [
    {
      key: "confirm",
      title: "Arm this card",
      content: (
        <div className="pb-1">
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">{result.sentence}</p>
          <p className="mt-3 text-[13px] leading-[1.4] text-sub">
            {hasVault
              ? "The agent trades it from your vault, inside your Charter. You can pause it any time."
              : "Arming needs your vault. Arm a habit in Habits first; it makes your vault."}
          </p>
        </div>
      ),
      primary: !hasVault
        ? { label: "Go to Habits", onClick: () => router.push("/habits") }
        : busy
          ? { label: "Arming", disabled: true }
          : { label: "Arm card", onClick: arm },
    },
    {
      key: "allow",
      title: `Allow ${symbol}`,
      content: (
        <div className="flex flex-col gap-2 pb-1">
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">Your vault must allow {symbol} before the card can buy it. Your wallet signs:</p>
          {calls.map((c, i) => (
            <CallReview key={i} call={c} index={i} total={calls.length} />
          ))}
        </div>
      ),
      primary: busy ? { label: "Waiting for wallet", disabled: true } : { label: "Sign in wallet", onClick: signAndConfirm },
    },
    {
      key: "armed",
      title: "Armed",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <Art name="seal" height={72} className="flex-none" />
          <div className="min-w-0">
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">The {symbol} card is armed.</p>
            {signed.map((tx) => (
              <a key={tx} href={hashscanTx(tx)} target="_blank" rel="noreferrer" className="more mt-1 text-[13px]">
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
      <TrayTrigger tray={tray} surfaceClassName="bg-primary group-hover:bg-primary-hi" className="btn btn-sm flex-none text-on-primary" disabled={Boolean(armed)} aria-label={armed ? "Card armed" : "Arm card"}>
        <TextMorph>{armed ? "Armed" : "Arm card"}</TextMorph>
      </TrayTrigger>
      <Tray tray={tray} steps={steps} step={step} onBack={() => (step === STEP.armed ? tray.close() : setStep(STEP.confirm))} error={error} />
    </>
  );
}
