"use client";

import { Wallet as WalletIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HoldButton } from "@/components/hold-button";
import type { IllustrationName } from "@/components/illustration";
import { useToast } from "@/components/toast";
import { Tray, type TrayHandle, type TrayStep } from "@/components/tray";
import { Skeleton } from "@/components/ui/skeleton";
import { claimFirst, summarize, TxError, TxReview, TxSending, TxSuccess, TxWaiting, type FirstMoment } from "@/components/tx";
import { readSession, writeSession } from "@/lib/hooks";
import type { Call } from "@/lib/types";
import { txUrl } from "@/lib/vault-calls";
import { useWallet } from "@/lib/wallet";
import { plainWalletError } from "@/lib/wallet/errors";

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
  /** A first-time moment for this account: success throws confetti once. */
  firstTime?: FirstMoment;
  /** Can't be undone: an alertdialog with a red-label confirm. On by itself with `hold`. */
  danger?: boolean;
  /** Centred above the title of the form and review steps. */
  illustration?: IllustrationName;
  /** The vaults the calls may target, when they are not (only) the signed-in one: an upgrade's new and old vault. */
  signOn?: readonly string[];
  /** Plain words for amounts the calls only carry in the smallest unit (what a trade returns at least, what a sale sells). */
  notes?: { token?: string; minOut?: string; sold?: string };
}

type Phase = "form" | "review" | "waiting" | "sending" | "done" | "error";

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

/** form → review → waiting for wallet → sending → success or error, in one modal. */
export function SignTray({ tray, form, reviewTitle, reviewNote, emptyNote, plan, hold, commit, done, formError, firstTime, danger, illustration, signOn, notes }: SignTrayProps) {
  const wallet = useWallet();
  const toast = useToast();
  const first: Phase = form ? "form" : "review";
  const [phase, setPhase] = useState<Phase>(first);
  const [calls, setCalls] = useState<Call[] | null>(null);
  // Signed calls stay signed: a retry never asks the wallet for them again.
  const [txIds, setTxIds] = useState<string[]>([]);
  const [commitFailed, setCommitFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedTx, setFailedTx] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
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
      setFailedTx(null);
      setCelebrate(false);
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
    const live = () => id === run.current;
    setError(null);
    setFailedTx(null);
    setCommitFailed(false);
    setPhase(ids.length < calls.length ? "waiting" : "sending");
    try {
      for (const call of calls.slice(ids.length)) {
        if (live()) setPhase("waiting");
        ids.push(await wallet.signCall(call, { onLate: signedLate(key, calls, ids.length), ...(signOn?.length ? { vault: signOn } : {}) }));
        saveSigned(key, [...ids]);
        if (live()) {
          setTxIds([...ids]);
          setPhase("sending");
        }
      }
    } catch (err) {
      const words = plainWalletError(err);
      const failed = (err as { txId?: string }).txId ?? ids.at(-1);
      toast({ title: words, tone: "error", view: failed ? { href: txUrl(failed), label: "View" } : undefined });
      if (live()) {
        setError(words);
        setFailedTx((err as { txId?: string }).txId ?? null);
        setPhase("error");
      }
      if (hold) throw err;
      return;
    }
    if (live()) setPhase("sending");
    try {
      await commit(ids);
      saveSigned(key, []);
      if (!live()) return;
      setCelebrate(firstTime ? claimFirst(wallet.me?.accountId, firstTime) : false);
      setPhase("done");
      toast({ title: done.toast, view: ids.length ? { href: txUrl(ids[ids.length - 1]) } : undefined });
    } catch (err) {
      const words = ids.length ? `Your signatures are done, but Alter could not save them: ${(err as Error).message}` : (err as Error).message;
      toast({ title: words, tone: "error", view: ids.length ? { href: txUrl(ids[ids.length - 1]), label: "View" } : undefined });
      if (live()) {
        setError(words);
        setFailedTx(ids.at(-1) ?? null);
        setCommitFailed(true);
        setPhase("error");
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
      illustration,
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
  const alert = Boolean(danger || hold);
  steps.push({
    key: "review",
    title: reviewTitle,
    illustration,
    content: (
      <div>
        {calls === null ? (
          <div aria-busy="true" className="flex flex-col gap-5">
            {reviewNote ? <div className="text-[15px] leading-[1.4] text-[var(--tx-sub)]">{reviewNote}</div> : null}
            <div className="flex flex-col gap-2">
              <Skeleton width={90} height={12} />
              <Skeleton width={150} height={36} radius={10} />
            </div>
            <Skeleton height={132} radius={20} />
          </div>
        ) : calls.length === 0 ? (
          <div className="flex flex-col gap-4">
            {reviewNote ? <div className="text-[15px] leading-[1.4] text-[var(--tx-sub)]">{reviewNote}</div> : null}
            <p className="rounded-[20px] bg-[var(--tx-tile)] px-5 py-4 text-[15px] leading-[1.4] text-[var(--tx-ink)]">{emptyNote ?? "Nothing to sign."}</p>
          </div>
        ) : (
          <TxReview calls={calls} payer={payer} txIds={txIds} note={reviewNote} notes={notes} />
        )}
        {hold && !allSigned ? (
          <div className="mt-6 flex justify-center pb-1">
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
            : { label: "Preparing", loading: true }
          : { label: signLabel, onClick: () => void execute(), icon: count > 0 ? <WalletIcon weight="bold" /> : undefined, danger: alert },
  });
  steps.push({
    key: "waiting",
    title: reviewTitle,
    content: <TxWaiting step={signed + 1} total={count} />,
  });
  steps.push({
    key: "sending",
    title: reviewTitle,
    content: <TxSending text={count === 0 ? "Saving your change." : undefined} />,
  });
  const partial = signed > 0 && signed < count;
  steps.push({
    key: "error",
    title: reviewTitle,
    content: <TxError reason={error ?? "Something went wrong."} txId={failedTx} note={partial ? `${signed} of ${count} signed. Try again asks only for the rest.` : undefined} />,
    primary: {
      label: "Try again",
      // A hold flow holds again for any new signature; a retry that only saves runs straight away.
      onClick: () => (hold && !allSigned ? (setError(null), setPhase("review")) : void execute()),
    },
  });
  const amount = calls ? (() => {
    const sum = summarize(calls);
    return sum.spend?.eth ?? sum.get?.eth ?? null;
  })() : null;
  steps.push({
    key: "done",
    title: done.title,
    content: <TxSuccess text={done.text} eth={amount} txIds={txIds} confetti={celebrate} />,
    primary: { label: "Done", onClick: tray.close },
  });

  const index = Math.max(0, steps.findIndex((s) => s.key === phase));
  const back = () => {
    run.current++;
    setError(null);
    if (phase === "done") return tray.close();
    setPhase(first);
  };

  return (
    <Tray
      tray={tray}
      steps={steps}
      step={index}
      onBack={phase === "waiting" || phase === "sending" ? undefined : back}
      locked={phase === "sending"}
      alert={alert}
      error={phase === "form" ? (formError ?? null) : phase === "review" ? error : null}
    />
  );
}
