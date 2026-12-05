"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { Art } from "@/components/art";
import { Tray, TrayTrigger, useTray, type TrayStep } from "@/components/tray";
import { cx } from "@/lib/cx";

type WalletChoice = "hashpack" | "walletconnect";

const CHOICES: { id: WalletChoice; name: string; note: string }[] = [
  { id: "hashpack", name: "HashPack", note: "Browser extension or phone app" },
  { id: "walletconnect", name: "Another Hedera wallet", note: "Any wallet that speaks WalletConnect" },
];

// Placeholder flow so the tray system can be reviewed; U3 replaces it with the real WalletConnect sign-in.
const NOT_WIRED = "Wallet connection is not part of this build yet.";

export function ConnectTray() {
  const tray = useTray();
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<WalletChoice>("hashpack");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tray.open) {
      const t = setTimeout(() => {
        setStep(0);
        setError(null);
      }, 300);
      return () => clearTimeout(t);
    }
  }, [tray.open]);

  useEffect(() => {
    if (step !== 1 || !tray.open) return;
    setError(null);
    const t = setTimeout(() => setError(NOT_WIRED), 2400);
    return () => clearTimeout(t);
  }, [step, attempt, tray.open]);

  const walletName = choice === "hashpack" ? "HashPack" : "your wallet";

  function moveChoice(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = CHOICES.findIndex((c) => c.id === choice);
    const next = CHOICES[(i + step + CHOICES.length) % CHOICES.length].id;
    setChoice(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
  }

  const steps: TrayStep[] = [
    {
      key: "choose",
      title: "Connect wallet",
      content: (
        <div>
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">
            Alter reads your account and asks your wallet to sign. It never holds your keys.
          </p>
          <div role="radiogroup" aria-label="Wallet" className="mt-5 flex flex-col gap-2" onKeyDown={moveChoice}>
            {CHOICES.map((c) => {
              const on = c.id === choice;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  data-choice={c.id}
                  onClick={() => setChoice(c.id)}
                  className={cx(
                    "flex h-[60px] items-center justify-between gap-3 rounded-[14px] px-4 text-left transition-[background-color,transform] duration-150 active:scale-[0.99]",
                    on ? "bg-chip" : "bg-field hover:bg-chip",
                  )}
                >
                  <span className="flex flex-col">
                    <span className="text-[15px] leading-5 font-medium tracking-[-0.01em] text-ink">{c.name}</span>
                    <span className="text-[13px] leading-[18px] text-sub">{c.note}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={cx(
                      "flex size-5 flex-none items-center justify-center rounded-full transition-colors duration-150",
                      on ? "bg-accent text-on-accent" : "shadow-[inset_0_0_0_1.5px_var(--hair)]",
                    )}
                  >
                    {on ? (
                      <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ),
      primary: { label: "Continue", onClick: () => setStep(1) },
    },
    {
      key: "connecting",
      title: choice === "hashpack" ? "Approve in HashPack" : "Approve in your wallet",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <Art name="hourglass" height={88} className="flex-none" />
          <div>
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">Open {walletName} and approve the connection.</p>
            <p className="mt-1.5 text-[13px] leading-[1.4] text-sub">Alter sees your account ID. Nothing is signed yet.</p>
          </div>
        </div>
      ),
      primary: error
        ? { label: "Try again", onClick: () => setAttempt((a) => a + 1) }
        : { label: "Connecting", disabled: true },
    },
  ];

  return (
    <>
      <TrayTrigger tray={tray} className="btn btn-sm text-on-accent">
        Connect wallet
      </TrayTrigger>
      <Tray tray={tray} steps={steps} step={step} onBack={() => setStep(0)} error={error} />
    </>
  );
}
