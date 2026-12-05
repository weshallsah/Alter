"use client";

import { useRouter } from "next/navigation";
import { Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { TokenMark } from "@/components/dashboard/rows";
import { Chip } from "@/components/dashboard/tile";
import { useToast } from "@/components/toast";
import { TextMorph, Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { claimFirst, TxError, TxReview, TxSending, TxSuccess, TxWaiting, useTxMachine } from "@/components/tx";
import { api } from "@/lib/client";
import type { CreatedCard } from "@/lib/types";
import { hashscanTx, useWallet } from "@/lib/wallet";
import { cardFigures, type CompiledCard } from "./chat-lib";

/** The card a chat-taught rule becomes: a tile with its sentence, its numbers, and arm or edit. */
export function CardPreview({
  result,
  armed,
  onArmed,
  onEdit,
}: {
  result: CompiledCard;
  armed?: { cardId: string; txIds: string[] };
  onArmed: (cardId: string, txIds: string[]) => void;
  onEdit: () => void;
}) {
  const figures = cardFigures(result.card);
  // With no exposure limit the default applies, which is not worth a line; anything else Alter assumed is.
  const notes = result.assumptions.filter((a) => !(result.card.conditions.maxExposurePct >= 100 && /exposure/i.test(a)));
  return (
    <article className="tile" aria-label={`${armed ? "Armed" : "Draft"} card: ${result.sentence}`}>
      <div className="flex items-center gap-3">
        <TokenMark symbol={result.tokenSymbol} />
        <p className="min-w-0 flex-1 truncate text-[17px] leading-6 font-medium tracking-[-0.01em] text-ink">{result.tokenSymbol} card</p>
        <Chip>{armed ? "Armed" : "Draft"}</Chip>
      </div>
      <p className="mt-5 text-[17px] leading-[1.5] tracking-[-0.01em] text-pretty text-ink">{result.sentence}</p>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {figures.map((f) => (
          <Figure key={f.label} label={f.label} value={f.value} />
        ))}
      </dl>
      {notes.length ? <p className="mt-5 text-[13px] leading-[1.45] text-sub">{notes.join(" ")}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
        <p className="flex-1 text-[13px] leading-[1.4] text-sub">{armed ? "Armed. The agent is watching it." : "Nothing is saved until you arm it."}</p>
        <div className="flex gap-2">
          {armed ? null : (
            <button type="button" onClick={onEdit} className="pill pill-secondary h-12 flex-1 px-6 sm:flex-none">
              Edit
            </button>
          )}
          <ArmTray result={result} armed={armed} onArmed={onArmed} />
        </div>
      </div>
    </article>
  );
}

/** "Within" over "24 hours": the number in serif, its unit a thin space after in grey. */
function Figure({ label, value }: { label: string; value: string }) {
  const m = /^([\d.,]+)\s*(.*)$/.exec(value);
  const [num, unit] = m ? [m[1]!, m[2]!] : [value, ""];
  return (
    <div className="min-w-0">
      <dt className="text-[13px] leading-[18px] text-sub">{label}</dt>
      <dd className="mt-1.5 flex items-baseline whitespace-nowrap text-ink">
        <span className="money text-[22px] leading-7">{num}</span>
        {unit ? <span className="text-[15px] leading-5 text-sub">{unit === "%" ? unit : `\u2009${unit}`}</span> : null}
      </dd>
    </div>
  );
}

const STEP = { confirm: 0, allow: 1, armed: 2 } as const;

/** Confirm → POST /cards → sign setTokenAllowed if the vault needs it → confirm → armed. */
function ArmTray({ result, armed, onArmed }: { result: CompiledCard; armed?: { cardId: string; txIds: string[] }; onArmed: (cardId: string, txIds: string[]) => void }) {
  const tray = useTray();
  const wallet = useWallet();
  const toast = useToast();
  const router = useRouter();
  const tx = useTxMachine();
  const [step, setStep] = useState<number>(STEP.confirm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedCard | null>(null);
  const [signed, setSigned] = useState<string[]>([]);
  const [celebrate, setCelebrate] = useState(false);
  const run = useRef(0);

  const resetTx = tx.reset;
  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      setBusy(false);
      setError(null);
      resetTx();
      if (step === STEP.armed) setStep(STEP.confirm);
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open, step, resetTx]);

  const symbol = result.tokenSymbol;
  const hasVault = Boolean(wallet.me?.vault);

  function landArmed(cardId: string, txIds: string[]) {
    onArmed(cardId, txIds);
    setCelebrate(claimFirst(wallet.me?.accountId, "card"));
    setStep(STEP.armed);
  }

  async function arm() {
    const id = run.current;
    setBusy(true);
    setError(null);
    try {
      const made = created ?? (await api<CreatedCard>("/cards", "POST", { ...result.card, confirmed: true }));
      if (id !== run.current) return;
      setCreated(made);
      if (made.calls.length === 0) landArmed(made.card.id, []);
      else setStep(STEP.allow);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    } finally {
      if (id === run.current) setBusy(false);
    }
  }

  async function signAndConfirm() {
    if (!created) return;
    const id = run.current;
    try {
      const txIds = [...signed];
      if (txIds.length >= created.calls.length) tx.send();
      for (const call of created.calls.slice(txIds.length)) {
        tx.sign(txIds.length + 1, created.calls.length);
        const txId = await wallet.signCall(call);
        txIds.push(txId);
        setSigned([...txIds]);
        tx.signed(txId);
        toast({ title: `Signed: ${call.label}`, view: { href: hashscanTx(txId) } });
      }
      await api(`/cards/${created.card.id}/confirm`, "POST", { txIds });
      if (id !== run.current) return;
      tx.succeed();
      landArmed(created.card.id, txIds);
    } catch (err) {
      if (id === run.current) tx.fail(err);
    }
  }

  const calls = created?.calls ?? [];
  const allowContent =
    tx.phase === "waiting" ? (
      <TxWaiting step={tx.step} total={tx.total} />
    ) : tx.phase === "sending" ? (
      <TxSending />
    ) : tx.phase === "error" ? (
      <TxError reason={tx.error ?? "Something went wrong."} txId={tx.failedTx} />
    ) : (
      <TxReview calls={calls} payer={wallet.me?.accountId ?? null} txIds={signed} note={`Your vault must allow ${symbol} before the card can buy it.`} />
    );
  const steps: TrayStep[] = [
    {
      key: "confirm",
      title: "Arm this card",
      illustration: "card-armed",
      content: (
        <div className="pb-1">
          <p className="text-[17px] leading-[1.4] tracking-[-0.01em] text-[var(--tx-ink)]">{result.sentence}</p>
          <p className="mt-3 text-[14px] leading-[1.4] text-[var(--tx-sub)]">
            {hasVault
              ? "The agent trades it from your vault, inside your Charter. You can pause it any time."
              : "Arming needs your vault. Arm a habit in Habits first; it makes your vault."}
          </p>
        </div>
      ),
      primary: !hasVault ? { label: "Go to Habits", onClick: () => router.push("/habits") } : busy ? { label: "Arming", loading: true } : { label: "Arm card", onClick: arm },
    },
    {
      key: `allow-${tx.phase}`,
      title: `Allow ${symbol}`,
      content: allowContent,
      primary:
        tx.phase === "waiting" || tx.phase === "sending"
          ? undefined
          : { label: tx.phase === "error" ? "Try again" : "Sign in wallet", onClick: signAndConfirm, icon: <WalletIcon weight="bold" /> },
    },
    {
      key: "armed",
      title: `The ${symbol} card is armed`,
      content: <TxSuccess illustration="card-armed" text="The agent is watching it." txIds={signed} confetti={celebrate} />,
      primary: { label: "Done", onClick: tray.close },
    },
  ];

  return (
    <>
      <TrayTrigger
        tray={tray}
        radius={999}
        surfaceClassName={armed ? "bg-tile-hi" : "bg-primary group-hover:bg-primary-hi"}
        className={armed ? "pill h-12 flex-1 px-6 text-sub sm:flex-none" : "pill h-12 flex-1 px-6 text-on-primary sm:flex-none"}
        disabled={Boolean(armed)}
        aria-label={armed ? "Card armed" : "Arm card"}
      >
        <TextMorph>{armed ? "Armed" : "Arm card"}</TextMorph>
      </TrayTrigger>
      <Tray
        tray={tray}
        steps={steps}
        step={step}
        locked={tx.phase === "sending"}
        onBack={step === STEP.armed ? undefined : () => (tx.phase === "error" ? tx.review() : setStep(STEP.confirm))}
        error={error}
      />
    </>
  );
}
