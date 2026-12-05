"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Art } from "@/components/art";
import { CallReview } from "@/components/call-review";
import { HoldButton } from "@/components/hold-button";
import { SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { Tray, type TrayHandle, type TrayStep } from "@/components/tray";
import type { Call } from "@/lib/types";
import { txUrl } from "@/lib/vault-calls";
import { useWallet } from "@/lib/wallet";

export interface SignTrayProps {
  tray: TrayHandle;
  /** An optional first step that collects a value; `next` answers a validation error or null. */
  form?: { title: string; content: ReactNode; next: () => string | null; label?: string };
  reviewTitle: string;
  reviewNote?: ReactNode;
  /** Shown when `plan` answers no calls (the change needs no signature). */
  emptyNote?: string;
  /** The exact calls to sign; runs when the review step opens. */
  plan: () => Promise<Call[]>;
  /** Review ends in a hold-to-confirm pill instead of a button. */
  hold?: { label: string; busyLabel: string; doneLabel: string; description: string };
  /** After every call is signed: tell the api, refresh what the place shows. */
  commit: (txIds: string[]) => Promise<void>;
  done: { title: string; text: string; toast: string };
  /** Error line in the form step, owned by the caller (inline validation). */
  formError?: string | null;
}

type Phase = "form" | "review" | "signing" | "done";

/** form → review the exact calls → sign in the wallet → done, in one tray. */
export function SignTray({ tray, form, reviewTitle, reviewNote, emptyNote, plan, hold, commit, done, formError }: SignTrayProps) {
  const wallet = useWallet();
  const toast = useToast();
  const first: Phase = form ? "form" : "review";
  const [phase, setPhase] = useState<Phase>(first);
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [signed, setSigned] = useState(0);
  const [txIds, setTxIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Bumped on close or back, so a late answer from an abandoned step is dropped.
  const run = useRef(0);
  const planRef = useRef(plan);
  useEffect(() => {
    planRef.current = plan;
  });

  useEffect(() => {
    if (tray.open) return;
    run.current++;
    const t = setTimeout(() => {
      setPhase(first);
      setCalls(null);
      setSigned(0);
      setTxIds([]);
      setError(null);
    }, 300);
    return () => clearTimeout(t);
  }, [tray.open, first]);

  const openReview = async () => {
    const id = ++run.current;
    setError(null);
    setCalls(null);
    setPhase("review");
    try {
      const next = await planRef.current();
      if (id === run.current) setCalls(next);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    }
  };

  useEffect(() => {
    if (tray.open && !form && phase === "review" && calls === null && error === null) void openReview();
    // Only on open: openReview handles its own retries.
  }, [tray.open]);

  async function execute() {
    if (!calls) return;
    const id = run.current;
    const ids: string[] = [];
    setError(null);
    setSigned(0);
    if (!hold) setPhase("signing");
    try {
      for (const call of calls) {
        ids.push(await wallet.signCall(call));
        if (id === run.current) setSigned(ids.length);
      }
      await commit(ids);
      if (id !== run.current) return;
      setTxIds(ids);
      setPhase("done");
      toast({ title: done.toast, view: ids.length ? { href: txUrl(ids[ids.length - 1]) } : undefined });
    } catch (err) {
      const words = (err as Error).message;
      toast({ title: words, tone: "error", view: ids.length ? { href: txUrl(ids[ids.length - 1]), label: "View" } : undefined });
      if (id === run.current) {
        setError(words);
        setPhase("review");
      }
      if (hold) throw err;
    }
  }

  const payer = wallet.me?.accountId ?? null;
  const count = calls?.length ?? 0;
  const signLabel = count === 0 ? "Save" : count === 1 ? "Sign" : `Sign ${count} calls`;

  const steps: TrayStep[] = [];
  if (form) {
    const submit = () => {
      if (form.next() === null) void openReview();
    };
    steps.push({
      key: "form",
      title: form.title,
      content: (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {form.content}
        </form>
      ),
      primary: { label: form.label ?? "Review", onClick: submit },
    });
  }
  steps.push({
    key: "review",
    title: reviewTitle,
    content: (
      <div>
        {reviewNote ? <div className="mb-4 text-[15px] leading-[1.4] tracking-[-0.01em] text-sub">{reviewNote}</div> : null}
        {calls === null ? (
          <div aria-busy="true" className="rounded-[14px] bg-field px-4 py-3">
            <SkeletonText size={15} width="70%" />
            <SkeletonText size={13} width="90%" />
            <SkeletonText size={13} width="50%" />
            <SkeletonText size={13} width="40%" />
          </div>
        ) : calls.length === 0 ? (
          <p className="rounded-[14px] bg-field px-4 py-3 text-[15px] leading-[1.4] text-ink">{emptyNote ?? "Nothing to sign."}</p>
        ) : (
          <CallReview calls={calls} payer={payer} />
        )}
        {hold ? (
          <div className="mt-5 flex justify-center pb-1">
            <HoldButton {...hold} disabled={!calls || calls.length === 0} onComplete={execute} className="w-full" />
          </div>
        ) : null}
      </div>
    ),
    primary: hold
      ? undefined
      : calls === null
        ? error
          ? { label: "Try again", onClick: () => void openReview() }
          : { label: "Preparing", disabled: true }
        : { label: signLabel, onClick: () => void execute() },
  });
  if (!hold) {
    steps.push({
      key: "signing",
      title: "Confirm in your wallet",
      content: (
        <div className="flex items-center gap-5 pb-1">
          <Art name="hourglass" height={80} className="flex-none" />
          <div>
            <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">
              {count === 0 ? "Saving your Charter." : `Signing ${Math.min(signed + 1, count)} of ${count}.`}
            </p>
            <p className="mt-1.5 text-[13px] leading-[1.4] text-sub">Each call waits for Hedera to confirm it, a few seconds each.</p>
          </div>
        </div>
      ),
      primary: { label: "Signing", disabled: true },
    });
  }
  steps.push({
    key: "done",
    title: done.title,
    content: (
      <div className="flex items-start gap-5 pb-1">
        <Art name="seal" height={72} className="flex-none" />
        <div className="min-w-0">
          <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">{done.text}</p>
          {txIds.map((tx) => (
            <a key={tx} href={txUrl(tx)} target="_blank" rel="noreferrer" className="more mt-1.5 block truncate font-mono !text-[12.5px]">
              {tx} <span aria-hidden="true">›</span>
            </a>
          ))}
        </div>
      </div>
    ),
    primary: { label: "Done", onClick: tray.close },
  });

  const index = Math.max(0, steps.findIndex((s) => s.key === phase));
  const back = () => {
    run.current++;
    setError(null);
    if (phase === "done") return tray.close();
    setPhase(first);
  };

  return <Tray tray={tray} steps={steps} step={index} onBack={back} error={phase === "form" ? (formError ?? null) : error} />;
}
