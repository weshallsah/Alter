"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Art } from "@/components/art";
import { Skeleton, SkeletonText } from "@/components/skeleton";
import { Switch } from "@/components/switch";
import { Tray, TrayTrigger, useTray, type TrayHandle, type TrayStep } from "@/components/tray";
import { setAdvanced, useAdvanced } from "@/lib/advanced";
import { cx } from "@/lib/cx";
import { setDark, useDark } from "@/lib/theme";
import { hashscanAccount, useWallet, type SignInRequest } from "@/lib/wallet";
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

/** The top bar's wallet control: the Connect wallet pill, or the account chip once signed in. Both grow the same tray. */
export function ConnectTray() {
  const wallet = useWallet();
  const tray = useTray();
  const signedIn = wallet.me !== null;
  const mode = useFrozenWhileOpen(tray.open, signedIn ? "account" : "connect");

  if (!wallet.checked) return <Skeleton className="h-[30px] w-[118px]" radius={15} />;

  return (
    <>
      <TrayTrigger
        tray={tray}
        surfaceClassName={signedIn ? "bg-chip group-hover:bg-chip-hi" : "bg-accent group-hover:bg-accent-hi"}
        className={cx("btn btn-sm", signedIn ? "font-mono !text-[13px] !tracking-normal text-ink" : "text-on-accent")}
        aria-label={signedIn ? `Signed in as ${wallet.me?.accountId}. Open account` : undefined}
      >
        {signedIn ? <ChipLabel id={wallet.me?.accountId ?? ""} /> : "Connect wallet"}
      </TrayTrigger>
      {mode === "account" ? <AccountFlow tray={tray} /> : <ConnectFlow tray={tray} />}
    </>
  );
}

/** The whole ID on wide screens; on a phone only its last four digits. */
function ChipLabel({ id }: { id: string }) {
  return (
    <>
      <span className="sm:hidden">…{id.slice(-4)}</span>
      <span className="hidden sm:inline">{id}</span>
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
      primary: { label: "Continue", onClick: () => setStep(STEP.connecting), disabled: !wallet.configured },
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
          <Art name="key" height={76} className="flex-none" />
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
    <div className="mt-4 rounded-[14px] bg-field px-4 py-3" aria-busy={!request}>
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

function AccountFlow({ tray }: { tray: TrayHandle }) {
  const wallet = useWallet();
  const advanced = useAdvanced();
  const dark = useDark();
  const [busy, setBusy] = useState(false);
  const me = wallet.me;

  useEffect(() => {
    if (!tray.open) setBusy(false);
  }, [tray.open]);

  async function disconnect() {
    setBusy(true);
    await wallet.disconnect();
    tray.close();
  }

  const steps: TrayStep[] = [
    {
      key: "account",
      title: "Your account",
      content: me ? (
        <dl className="flex flex-col">
          <Row label="Account">
            <span className="flex items-center gap-1">
              <a href={hashscanAccount(me.accountId)} target="_blank" rel="noreferrer" className="font-mono text-[14px] text-ink underline-offset-2 hover:underline">
                {me.accountId}
              </a>
              <CopyButton text={me.accountId} />
            </span>
          </Row>
          {advanced ? (
            <Row label="EVM address" stack>
              <span className="font-mono text-[12px] break-all text-ink md:text-[13px]">{me.evmAddress}</span>
            </Row>
          ) : null}
          {advanced ? (
            <Row label="Vault">
              {me.vault ? (
                <a href={me.vault.url} target="_blank" rel="noreferrer" className="font-mono text-[14px] text-ink underline-offset-2 hover:underline">
                  {me.vault.contractId}
                </a>
              ) : (
                <span className="text-[15px] text-sub">No vault yet</span>
              )}
            </Row>
          ) : null}
          <SwitchRow label="Advanced" checked={advanced} onChange={setAdvanced} />
          <SwitchRow label="Dark mode" checked={dark} onChange={setDark} />
        </dl>
      ) : (
        <div className="h-[132px]" />
      ),
      primary: busy ? { label: "Disconnecting", disabled: true } : { label: "Disconnect", onClick: disconnect },
    },
  ];

  return <Tray tray={tray} steps={steps} step={0} />;
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-6 border-b border-hair py-2 last:border-b-0">
      <dt className="text-[15px] tracking-[-0.01em] text-ink">{label}</dt>
      <dd>
        <Switch checked={checked} onChange={onChange} label={label} />
      </dd>
    </div>
  );
}

/** Copies the text; the icon turns into a check for a moment. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="icon-btn !bg-transparent text-sub hover:!bg-chip hover:text-ink"
      aria-label={done ? "Copied" : "Copy account ID"}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setDone(true), () => {});
      }}
    >
      <span className="relative block size-[15px]">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={cx("absolute inset-0 transition-[opacity,transform] duration-150 ease-out", done ? "scale-75 opacity-0" : "opacity-100")}
        >
          <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
          <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
        </svg>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={cx("absolute inset-0 transition-[opacity,transform] duration-150 ease-out", done ? "opacity-100" : "scale-75 opacity-0")}
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    </button>
  );
}

/** `stack` puts a long value under its label instead of beside it. */
function Row({ label, stack, children }: { label: string; stack?: boolean; children: ReactNode }) {
  return (
    <div
      className={cx(
        "flex min-h-[44px] border-b border-hair py-2 last:border-b-0",
        stack ? "flex-col justify-center gap-0.5" : "items-center justify-between gap-6",
      )}
    >
      <dt className="flex-none text-[13px] text-sub">{label}</dt>
      <dd className={cx("min-w-0", !stack && "text-right")}>{children}</dd>
    </div>
  );
}
