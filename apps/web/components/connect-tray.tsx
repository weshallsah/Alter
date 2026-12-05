"use client";

import { Check, Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AccountMenu, SettingsMenu } from "@/components/account-menu";
import { Skeleton, SkeletonText } from "@/components/skeleton";
import { Tray, TrayTrigger, useTray, type TrayHandle, type TrayStep } from "@/components/tray";
import { cx } from "@/lib/cx";
import { useWallet, type SignInRequest } from "@/lib/wallet";
import { NOT_CONFIGURED } from "@/lib/wallet/config";

type WalletChoice = "hashpack" | "any";

const CHOICES: { id: WalletChoice; name: string; note: string }[] = [
  { id: "hashpack", name: "HashPack", note: "Browser extension or phone app" },
  { id: "any", name: "Another Hedera wallet", note: "Any wallet that speaks WalletConnect" },
];

const STEP = { choose: 0, connecting: 1, signIn: 2, done: 3 } as const;

/** Holds `live` while the tray is open, so finishing sign-in mid-flow does not swap the tray's content. */
function useFrozenWhileOpen<T>(open: boolean, live: T): T {
  const [frozen, setFrozen] = useState(live);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setFrozen(live);
  }
  return open ? frozen : live;
}

/**
 * The wallet control. In the top bar (`place="bar"`): the Connect wallet pill, or the account avatar and its menu once
 * signed in. Elsewhere: the Connect wallet pill, sized for a tile (`"tile"`) or a calm state (`"inline"`).
 */
export function ConnectTray({ place = "inline" }: { place?: "bar" | "tile" | "inline" }) {
  const wallet = useWallet();
  const tray = useTray();
  const signedIn = wallet.me !== null;
  const mode = useFrozenWhileOpen(tray.open, signedIn ? "account" : "connect");

  if (!wallet.checked) return place === "bar" ? <Skeleton className="size-11" radius={22} /> : <Skeleton className="h-10 w-[140px]" radius={20} />;
  if (mode === "account" && place === "bar") return <AccountMenu />;

  const size = place === "tile" ? "h-14 w-full px-7 text-[16px] font-medium" : place === "bar" ? "h-11 px-5 text-[15px] font-medium" : "";
  return (
    <>
      {place === "bar" ? <SettingsMenu /> : null}
      <TrayTrigger
        tray={tray}
        surfaceClassName="bg-primary group-hover:bg-primary-hi"
        className={cx("btn text-on-primary", size)}
        radius={place === "tile" ? 28 : place === "bar" ? 22 : 20}
      >
        {place === "bar" ? (
          <>
            <span className="sm:hidden">Connect</span>
            <span className="hidden sm:inline">Connect wallet</span>
          </>
        ) : (
          "Connect wallet"
        )}
      </TrayTrigger>
      <ConnectFlow tray={tray} />
    </>
  );
}

function ConnectFlow({ tray }: { tray: TrayHandle }) {
  const wallet = useWallet();
  const [step, setStep] = useState<number>(STEP.choose);
  const [choice, setChoice] = useState<WalletChoice>("hashpack");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<SignInRequest | null>(null);
  const [signing, setSigning] = useState(false);
  // Each async step takes a run number; back, close or retry bumps it so a late answer is dropped.
  const run = useRef(0);
  const { connect, prepareSignIn } = wallet;

  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      setStep(STEP.choose);
      setError(null);
      setRequest(null);
      setSigning(false);
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open]);

  useEffect(() => {
    if (!tray.open || step !== STEP.connecting) return;
    const id = ++run.current;
    setError(null);
    connect(choice).then(
      () => id === run.current && setStep(STEP.signIn),
      (err: Error) => id === run.current && setError(err.message),
    );
  }, [tray.open, step, attempt, connect, choice]);

  // A fresh nonce each time the sign-in step shows: the api spends it on every verify.
  useEffect(() => {
    if (!tray.open || step !== STEP.signIn) return;
    const id = ++run.current;
    setRequest(null);
    setError(null);
    prepareSignIn().then(
      (r) => id === run.current && setRequest(r),
      (err: Error) => id === run.current && setError(err.message),
    );
  }, [tray.open, step, attempt, prepareSignIn]);

  useEffect(() => {
    if (!tray.open || step !== STEP.done) return;
    const t = setTimeout(tray.close, 1800);
    return () => clearTimeout(t);
  }, [tray.open, step, tray.close]);

  async function signIn() {
    if (!request) return;
    const id = run.current;
    setSigning(true);
    setError(null);
    try {
      await wallet.signIn(request);
      if (id === run.current) setStep(STEP.done);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    } finally {
      if (id === run.current) setSigning(false);
    }
  }

  function moveChoice(e: KeyboardEvent<HTMLDivElement>) {
    const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = CHOICES.findIndex((c) => c.id === choice);
    const next = CHOICES[(i + d + CHOICES.length) % CHOICES.length].id;
    setChoice(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
  }

  const walletName = choice === "hashpack" ? "HashPack" : "your wallet";
  const account = wallet.account ?? "";

  const steps: TrayStep[] = [
    {
      key: "choose",
      title: "Connect wallet",
      content: (
        <div>
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">
            Alter reads your account and asks your wallet to sign. It never holds your keys.
          </p>
          <div role="radiogroup" aria-label="Wallet" className="mt-4 flex flex-col" onKeyDown={moveChoice}>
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
                    "group flex h-[60px] items-center justify-between gap-3 border-b border-hair text-left last:border-b-0",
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
                      on ? "bg-primary text-on-primary" : "shadow-[inset_0_0_0_1.5px_var(--line)] group-hover:shadow-[inset_0_0_0_1.5px_var(--grey)]",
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
      primary: { label: "Continue", onClick: () => setStep(STEP.connecting), disabled: !wallet.configured },
    },
    {
      key: "connecting",
      title: choice === "hashpack" ? "Approve in HashPack" : "Approve in your wallet",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <span aria-hidden="true" className="flex size-16 flex-none items-center justify-center rounded-full bg-tile text-ink">
            <WalletIcon size={28} />
          </span>
          <div>
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">Open {walletName} and approve the connection.</p>
            <p className="mt-1.5 text-[13px] leading-[1.4] text-sub">Alter sees your account ID. Nothing is signed yet.</p>
          </div>
        </div>
      ),
      primary: error ? { label: "Try again", onClick: () => setAttempt((a) => a + 1) } : { label: "Connecting", disabled: true },
    },
    {
      key: "sign-in",
      title: "Sign in",
      content: (
        <div>
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">
            {choice === "hashpack" ? "HashPack" : "Your wallet"} will ask you to sign this message. It proves you hold{" "}
            <span className="font-mono text-[14px] text-ink">{account}</span>, costs nothing and moves no funds.
          </p>
          <SignedMessage request={request} />
        </div>
      ),
      primary: error
        ? { label: "Try again", onClick: () => setAttempt((a) => a + 1) }
        : signing
          ? { label: "Signing", disabled: true }
          : { label: "Sign in", onClick: signIn, disabled: !request },
    },
    {
      key: "done",
      title: "Signed in",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <span aria-hidden="true" className="flex size-16 flex-none items-center justify-center rounded-full bg-lime text-on-pastel">
            <Check size={28} weight="bold" />
          </span>
          <div className="min-w-0">
            <p className="font-mono text-[15px] leading-[1.4] text-ink">{account}</p>
            <p className="mt-1.5 text-[13px] leading-[1.4] text-sub">Alter can now ask your wallet to sign. Your keys stay in your wallet.</p>
          </div>
        </div>
      ),
      primary: { label: "Done", onClick: tray.close },
    },
  ];

  const shownError = !wallet.configured && step === STEP.choose ? NOT_CONFIGURED : error;

  return (
    <Tray
      tray={tray}
      steps={steps}
      step={step}
      onBack={() => (step === STEP.done ? tray.close() : setStep(STEP.choose))}
      error={shownError}
    />
  );
}

/** The exact text the wallet signs (spec D5), line for line, values in mono. */
function SignedMessage({ request }: { request: SignInRequest | null }) {
  return (
    <div className="mt-4 border-t border-hair pt-3" aria-busy={!request}>
      <p className="text-[13px] leading-[18px] text-grey">Message</p>
      {request ? (
        <p className="mt-1 text-[15px] leading-[22px] text-ink" aria-label={`Message to sign: ${request.message}`}>
          {request.message.split("\n").map((line, i) => {
            const at = line.indexOf(": ");
            return (
              <span key={i} className="block">
                {at > 0 ? (
                  <>
                    <span className="text-sub">{line.slice(0, at + 2)}</span>
                    <span className="font-mono text-[12px] break-all md:text-[14px]">{line.slice(at + 2)}</span>
                  </>
                ) : (
                  line
                )}
              </span>
            );
          })}
        </p>
      ) : (
        <div className="mt-1">
          <SkeletonText size={15} lineHeight={22 / 15} width="40%" />
          <SkeletonText size={15} lineHeight={22 / 15} width="52%" />
          <SkeletonText size={15} lineHeight={22 / 15} width="92%" />
        </div>
      )}
    </div>
  );
}
