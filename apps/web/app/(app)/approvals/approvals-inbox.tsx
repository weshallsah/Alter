"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { HoldButton } from "@/components/hold-button";
import { PlaceState } from "@/components/place";
import { Skeleton, SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { TextMorph } from "@/components/tray";
import { api } from "@/lib/client";
import { flyToPlace } from "@/lib/fly-to-place";
import { exitFast, spring } from "@/lib/motion";
import type { ApprovalRow } from "@/lib/types";
import { hbarText, txUrl } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import { txIdOf } from "@/lib/wallet/errors";

/** A schedule made without an explicit expiry lapses 30 minutes after creation (packages/chain schedule.ts). */
const SCHEDULE_LIFE_MS = 30 * 60_000;

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function ApprovalsInbox() {
  const vault = useVaultState();
  const now = useNow(15_000);
  const art = { art: "envelope-empty" as const, artWidth: 200 };

  if (!vault.checked) return <InboxSkeleton />;
  if (!vault.signedIn) return <PlaceState {...art} title="Connect a wallet to see what waits for your signature." />;
  if (!vault.hasVault || (vault.pending && vault.pending.length === 0)) {
    return (
      <PlaceState
        {...art}
        title="Nothing waiting for your signature."
        hint="A trade over your per-trade limit waits here until you sign it or it expires."
      />
    );
  }
  if (!vault.pending) return <InboxSkeleton />;

  return (
    <ul aria-label="Waiting for your signature">
      <AnimatePresence initial={false} mode="popLayout">
        {vault.pending.map((a) => (
          <ApprovalItem key={a.id} approval={a} now={now} limit={vault.view?.perTradeLimit ?? null} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

function ApprovalItem({ approval: a, now, limit }: { approval: ApprovalRow; now: number; limit: number | null }) {
  const wallet = useWallet();
  const vault = useVaultState();
  const toast = useToast();
  const ref = useRef<HTMLLIElement>(null);
  const reduce = useReducedMotion();
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);

  const token = a.intent.tokenOutSymbol ?? a.intent.tokenOut;
  const leftMs = Date.parse(a.createdAt) + SCHEDULE_LIFE_MS - now;
  const expired = leftMs <= 0;
  const busy = rejecting || gone;

  function leave(label: string) {
    setGone(true);
    if (ref.current) flyToPlace(ref.current, "/log", label);
    vault.dropPending(a.id);
  }

  async function sign() {
    if (!a.scheduleId) throw new Error("This ask has no scheduled transaction.");
    setError(null);
    let txId: string;
    try {
      txId = await wallet.signSchedule(a.scheduleId);
    } catch (err) {
      const words = (err as Error).message;
      const failed = txIdOf(err);
      setError(words);
      toast({ title: words, tone: "error", view: failed ? { href: txUrl(failed) } : undefined });
      throw err;
    }
    try {
      await api(`/approvals/${a.id}`, "POST", { approved: true, txId });
    } catch (err) {
      const words = `Signed on Hedera, but Alter could not record it: ${(err as Error).message}`;
      setError(words);
      toast({ title: words, tone: "error", view: { href: txUrl(txId) } });
      return;
    }
    toast({ title: `Signed. The ${token} buy runs when Hedera executes it.`, view: { href: txUrl(txId) } });
    // A beat on "Signed" before the item leaves for the Log.
    await new Promise((r) => setTimeout(r, 380));
    leave("Asked, you signed");
  }

  async function reject() {
    setRejecting(true);
    setError(null);
    try {
      await api(`/approvals/${a.id}`, "POST", { approved: false });
      toast({ title: `Rejected. Alter won't buy ${token}.` });
      leave("Asked, you rejected");
    } catch (err) {
      setError((err as Error).message);
      setRejecting(false);
    }
  }

  return (
    <motion.li
      ref={ref}
      layout
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: gone ? 0 : 1, scale: 1, transition: gone ? { duration: 0.12 } : spring }}
      exit={{ opacity: 0, transition: exitFast }}
      data-approval={a.id}
      className="border-b border-hair py-7 first:pt-0 last:border-b-0"
    >
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-[28px] leading-[34px] font-medium tracking-[-0.025em] text-ink tabular-nums">
          {hbarText(a.intent.amountIn)} HBAR <span className="text-sub">→</span> {token}
        </p>
        <p className={expired ? "flex-none text-[13px] text-refuse" : "flex-none text-[13px] text-sub tabular-nums"}>
          {expired ? "Expired" : `Expires in ${Math.max(1, Math.ceil(leftMs / 60_000))} min`}
        </p>
      </div>
      <p className="mt-2 text-[15px] leading-[1.4] tracking-[-0.01em] text-text2">{a.card.sentence}</p>
      <p className="mt-1 text-[13px] leading-[1.4] text-sub">
        {limit !== null ? `Over your ${hbarText(limit)} HBAR per-trade limit` : "Over your per-trade limit"}
        {a.scheduleId ? (
          <>
            {" · schedule "}
            <a href={a.scheduleUrl ?? undefined} target="_blank" rel="noreferrer" className="font-mono text-ink underline-offset-2 hover:underline">
              {a.scheduleId}
            </a>
          </>
        ) : null}
      </p>

      <div className="mt-5 flex items-center gap-5">
        <HoldButton
          label="Hold to sign"
          busyLabel="Signing"
          doneLabel="Signed"
          description={`Press and hold to sign schedule ${a.scheduleId ?? ""}: buy ${token} with ${hbarText(a.intent.amountIn)} HBAR.`}
          disabled={expired || busy || !a.scheduleId}
          onComplete={sign}
        />
        <button type="button" className="more rounded px-1 text-[15px] disabled:opacity-50" onClick={reject} disabled={busy}>
          <TextMorph>{rejecting ? "Rejecting" : "Reject"}</TextMorph>
        </button>
      </div>
      <p aria-live="polite" className="mt-2 min-h-[18px] text-[13px] leading-[18px] text-refuse">
        {error ?? ""}
      </p>
    </motion.li>
  );
}

function InboxSkeleton() {
  return (
    <div role="status" aria-label="Loading approvals">
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="border-b border-hair py-7 first:pt-0 last:border-b-0">
          <span className="flex h-[34px] items-center">
            <Skeleton className="h-[24px] w-[200px]" radius={6} />
          </span>
          <div className="mt-2">
            <SkeletonText size={15} width="80%" />
            <SkeletonText size={13} width="50%" />
          </div>
          <div className="mt-5 flex items-center gap-5">
            <Skeleton className="h-11 w-[168px]" radius={22} />
          </div>
          <div className="mt-2 h-[18px]" />
        </div>
      ))}
    </div>
  );
}
