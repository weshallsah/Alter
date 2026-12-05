"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Art } from "@/components/art";
import { CallReview } from "@/components/call-review";
import { HoldButton } from "@/components/hold-button";
import { SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { Tray, type TrayHandle, type TrayStep } from "@/components/tray";
import { readSession, writeSession } from "@/lib/hooks";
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

// Signatures per plan outlive the tray (and a reload) until the commit lands, so no call is signed twice.
const signedByPlan = new Map<string, string[]>();
const storeKey = (planKey: string) => `alter.signed:${planKey}`;

function loadSigned(planKey: string): string[] {
  const ids = signedByPlan.get(planKey) ?? readSession<string[]>(storeKey(planKey));
  return Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : [];
}

function saveSigned(planKey: string, ids: string[]) {
  if (!planKey) return;
  if (ids.length) signedByPlan.set(planKey, ids);
  else signedByPlan.delete(planKey);
  writeSession(storeKey(planKey), ids.length ? ids : null);
}

/** form → review the exact calls → sign in the wallet → done, in one tray. */
export function SignTray({ tray, form, reviewTitle, reviewNote, emptyNote, plan, hold, commit, done, formError }: SignTrayProps) {
  const wallet = useWallet();
  const toast = useToast();
  const first: Phase = form ? "form" : "review";
  const [phase, setPhase] = useState<Phase>(first);
  const [calls, setCalls] = useState<Call[] | null>(null);
  // Signed calls stay signed: a retry never asks the wallet for them again.
  const [txIds, setTxIds] = useState<string[]>([]);
  const [commitFailed, setCommitFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped on close or back, so a late answer from an abandoned step is dropped.
  const run = useRef(0);
  const planKey = useRef("");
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
      setTxIds([]);
      setCommitFailed(false);
      setError(null);
      planKey.current = "";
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
      if (id !== run.current) return;
      // Signatures belong to the exact calls: the same plan picks up what was signed, a changed plan starts unsigned.
      const key = JSON.stringify(next);
      if (key !== planKey.current) setCommitFailed(false);
      setTxIds(loadSigned(key).slice(0, next.length));
      planKey.current = key;
      setCalls(next);
    } catch (err) {
      if (id === run.current) setError((err as Error).message);
    }
  };

  useEffect(() => {
    if (tray.open && !form && phase === "review" && calls === null && error === null) void openReview();
    // Only on open: openReview handles its own retries.
  }, [tray.open]);

  /** Signs only the calls not yet signed, then commits; once all are signed a retry only commits. */
  async function execute() {
    if (!calls) return;
    const id = run.current;
    const key = planKey.current;
    const ids = [...txIds];
    setError(null);
    setCommitFailed(false);
    if (!hold) setPhase("signing");
    try {
      for (const call of calls.slice(ids.length)) {
        ids.push(await wallet.signCall(call, { onLate: signedLate(key, calls, ids.length) }));
        saveSigned(key, [...ids]);
        if (id === run.current) setTxIds([...ids]);
      }
    } catch (err) {
      const words = (err as Error).message;
      const failedTx = (err as { txId?: string }).txId ?? ids.at(-1);
      toast({ title: words, tone: "error", view: failedTx ? { href: txUrl(failedTx), label: "View" } : undefined });
      if (id === run.current) {
        setError(words);
        setPhase("review");
      }
      if (hold) throw err;
      return;
    }
    try {
      await commit(ids);
      saveSigned(key, []);
      if (id !== run.current) return;
      setPhase("done");
      toast({ title: done.toast, view: ids.length ? { href: txUrl(ids[ids.length - 1]) } : undefined });
    } catch (err) {
      const words = ids.length ? `Your signatures are done, but Alter could not save them: ${(err as Error).message}` : (err as Error).message;
      toast({ title: words, tone: "error", view: ids.length ? { href: txUrl(ids[ids.length - 1]), label: "View" } : undefined });
      if (id === run.current) {
        setError(words);
        setCommitFailed(true);
        setPhase("review");
      }
      if (hold) throw err;
    }
  }

  /** The wallet signed call `index` after Cancel: keep it, and commit once every call is signed. */
  function signedLate(key: string, all: Call[], index: number) {
    return async (txId: string) => {
      const ids = loadSigned(key);
      if (ids.length !== index) return;
      ids.push(txId);
      saveSigned(key, ids);
      if (planKey.current === key) setTxIds([...ids]);
      if (ids.length < all.length) return;
      await commit(ids);
      saveSigned(key, []);
      if (planKey.current === key) setPhase("done");
    };
  }

  const payer = wallet.me?.accountId ?? null;
  const count = calls?.length ?? 0;
  const signed = txIds.length;
  const allSigned = calls !== null && signed >= count && (signed > 0 || commitFailed);
  const signLabel = allSigned ? "Try again" : count === 0 ? "Save" : signed > 0 ? "Sign the rest" : count === 1 ? "Sign" : `Sign ${count} calls`;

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
          <CallReview calls={calls} payer={payer} txIds={txIds} />
        )}
        {hold && !allSigned ? (
          <div className="mt-5 flex justify-center pb-1">
            <HoldButton {...hold} disabled={!calls || calls.length === 0} onComplete={execute} className="w-full" />
          </div>
        ) : null}
      </div>
    ),
    primary: allSigned
      ? { label: "Try again", onClick: () => void execute() }
      : hold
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
              {count === 0 ? "Saving your Charter." : signed >= count ? "Signed. Saving what you signed." : `Signing ${signed + 1} of ${count}.`}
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
