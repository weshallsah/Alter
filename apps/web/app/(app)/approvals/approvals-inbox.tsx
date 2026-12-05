"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { CallItem } from "@/components/call-review";
import { HoldButton } from "@/components/hold-button";
import { PlaceState } from "@/components/place";
import { Skeleton, SkeletonText } from "@/components/skeleton";
import { useToast } from "@/components/toast";
import { TextMorph } from "@/components/tray";
import { api } from "@/lib/client";
import { flyToPlace } from "@/lib/fly-to-place";
import { readSession, writeSession } from "@/lib/hooks";
import { exitFast, spring } from "@/lib/motion";
import type { ReviewCall } from "@/lib/describe-call";
import type { ApprovalRow, Vault } from "@/lib/types";
import { hbarText, txUrl } from "@/lib/vault-calls";
import { useVaultState } from "@/lib/vault-state";
import { useWallet } from "@/lib/wallet";
import { txIdOf } from "@/lib/wallet/errors";

/** A schedule made without an explicit expiry lapses 30 minutes after creation (packages/chain schedule.ts). */
const SCHEDULE_LIFE_MS = 30 * 60_000;

/** Every answer names the schedule it checked, so a check never vouches for a different schedule. */
type ScheduleState = { scheduleId: string | null } & (
  | { state: "loading" }
  | { state: "ok"; call: ReviewCall; notes: { token: string; minOut: string } }
  | { state: "refused"; problems: string[] }
  | { state: "unread"; message: string }
);

const REFUSAL = "This request doesn't match what Alter showed you, so it can't be signed.";

/** Reads the schedule from Hedera and checks it is the ownerSwap the ask shows, before anything can be signed. */
function useScheduleCheck(a: ApprovalRow, vault: Vault | null, token: string): [ScheduleState, () => void] {
  const [check, setCheck] = useState<ScheduleState>({ scheduleId: null, state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const vaultId = vault?.contractId ?? null;
  const vaultAddress = vault?.address ?? null;
  const owner = vault?.ownerAccountId ?? null;
  useEffect(() => {
    if (!a.scheduleId || !vaultId || !vaultAddress || !owner) return;
    const scheduleId = a.scheduleId;
    let alive = true;
    setCheck({ scheduleId, state: "loading" });
    (async (): Promise<ScheduleState> => {
      const m = await import("@/lib/schedule-check");
      const schedule = await m.fetchSchedule(scheduleId);
      const decoded = m.decodeSchedule(schedule.transaction_body);
      const minAmountOut = a.minAmountOut && /^\d+$/.test(a.minAmountOut) ? BigInt(a.minAmountOut) : null;
      const problems = m.checkSchedule(decoded, {
        vault: { contractId: vaultId, address: vaultAddress },
        owner,
        tokenOut: a.intent.tokenOut,
        amountInTinybar: m.toTinybar(a.intent.amountIn),
        minAmountOut,
      }, schedule);
      if (problems.length) return { scheduleId, state: "refused", problems };
      const decimals = await m.fetchDecimals(a.intent.tokenOut);
      const min = decoded.minAmountOut!;
      return {
        scheduleId,
        state: "ok",
        call: {
          label: `Buy ${token} with ${hbarText(a.intent.amountIn)} HBAR from your vault`,
          contractId: decoded.contractNum ?? vaultId,
          fn: "ownerSwap",
          args: [decoded.tokenOut!, decoded.amountIn!.toString(), min.toString()],
          gas: decoded.gas,
        },
        notes: { token, minOut: decimals === null ? `${min} of the smallest unit` : `${m.unitsText(min, decimals)} ${token}` },
      };
    })().then(
      (next) => alive && setCheck(next),
      (err: unknown) => alive && setCheck({ scheduleId, state: "unread", message: err instanceof Error ? err.message : "Could not read the schedule." }),
    );
    return () => {
      alive = false;
    };
  }, [a.scheduleId, a.minAmountOut, a.intent.tokenOut, a.intent.amountIn, vaultId, vaultAddress, owner, token, attempt]);
  const current: ScheduleState = check.scheduleId === a.scheduleId ? check : { scheduleId: a.scheduleId, state: "loading" };
  return [current, () => setAttempt((n) => n + 1)];
}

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
  if (!vault.pending && vault.pendingError) {
    return (
      <PlaceState
        {...art}
        title="Alter couldn't load what waits for your signature."
        hint={vault.pendingError}
        action={
          <button type="button" className="btn btn-sm bg-chip text-ink hover:bg-chip-hi" onClick={() => void vault.refresh()}>
            Try again
          </button>
        }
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
  // A ScheduleSign that landed but Alter didn't record: kept so a retry only saves, never signs twice.
  const signedKey = `alter.approval-signed:${a.id}`;
  const [signedTxId, setSignedTxId] = useState<string | null>(() => readSession<string>(signedKey));
  const [saving, setSaving] = useState(false);

  const token = a.intent.tokenOutSymbol ?? a.intent.tokenOut;
  const leftMs = Date.parse(a.createdAt) + SCHEDULE_LIFE_MS - now;
  const expired = leftMs <= 0;
  const busy = rejecting || gone || saving;
  const [check, recheck] = useScheduleCheck(a, wallet.me?.vault ?? null, token);

  function leave(label: string) {
    setGone(true);
    if (ref.current) flyToPlace(ref.current, "/activity", label);
    vault.dropPending(a.id);
  }

  async function sign() {
    const scheduleId = a.scheduleId;
    if (!scheduleId) throw new Error("This ask has no scheduled transaction.");
    if (check.state !== "ok" || check.scheduleId !== scheduleId) throw new Error(REFUSAL);
    if (signedTxId) return save(signedTxId);
    setError(null);
    let txId: string;
    try {
      txId = await wallet.signSchedule(scheduleId, { onLate: (late) => keep(late) });
    } catch (err) {
      const words = (err as Error).message;
      const failed = txIdOf(err);
      setError(words);
      toast({ title: words, tone: "error", view: failed ? { href: txUrl(failed) } : undefined });
      throw err;
    }
    await keep(txId);
  }

  async function keep(txId: string) {
    writeSession(signedKey, txId);
    setSignedTxId(txId);
    await save(txId);
  }

  /** Tells Alter about a ScheduleSign the wallet sent. Never asks the wallet again. */
  async function save(txId: string) {
    setError(null);
    setSaving(true);
    try {
      await api(`/approvals/${a.id}`, "POST", { approved: true, txId });
    } catch (err) {
      const words = `Signed on Hedera, but Alter could not record it: ${(err as Error).message}`;
      setError(words);
      toast({ title: words, tone: "error", view: { href: txUrl(txId) } });
      setSaving(false);
      return;
    }
    writeSession(signedKey, null);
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

      {a.scheduleId ? <ScheduleReview check={check} payer={wallet.me?.accountId ?? null} onRetry={recheck} /> : null}

      <div className="mt-5 flex items-center gap-5">
        {signedTxId ? (
          <>
            <button type="button" className="btn btn-fill h-11 min-w-[168px] px-6 disabled:opacity-60" onClick={() => void save(signedTxId)} disabled={busy}>
              <TextMorph>{saving || gone ? "Saving" : "Save again"}</TextMorph>
            </button>
            <a href={txUrl(signedTxId)} target="_blank" rel="noreferrer" className="more text-[15px]">
              View <span aria-hidden="true">›</span>
            </a>
          </>
        ) : (
          <>
            <HoldButton
              label="Hold to sign"
              busyLabel="Signing"
              doneLabel="Signed"
              description={`Press and hold to sign schedule ${a.scheduleId ?? ""}: buy ${token} with ${hbarText(a.intent.amountIn)} HBAR.`}
              disabled={expired || busy || !a.scheduleId || check.state !== "ok" || check.scheduleId !== a.scheduleId}
              onComplete={sign}
            />
            <button type="button" className="more rounded px-1 text-[15px] disabled:opacity-50" onClick={reject} disabled={busy}>
              <TextMorph>{rejecting ? "Rejecting" : "Reject"}</TextMorph>
            </button>
          </>
        )}
      </div>
      <p aria-live="polite" className="mt-2 min-h-[18px] text-[13px] leading-[18px] text-refuse">
        {error ?? ""}
      </p>
    </motion.li>
  );
}

function ScheduleReview({ check, payer, onRetry }: { check: ScheduleState; payer: string | null; onRetry: () => void }) {
  if (check.state === "ok") {
    return (
      <div className="mt-4">
        <CallItem call={check.call} payer={payer} notes={check.notes} />
      </div>
    );
  }
  if (check.state === "loading") {
    return (
      <div aria-busy="true" aria-label="Reading the schedule from Hedera" className="mt-4 rounded-[14px] bg-field px-4 py-3">
        <SkeletonText size={15} width="70%" />
        <SkeletonText size={13} width="90%" />
        <SkeletonText size={13} width="60%" />
        <SkeletonText size={13} width="50%" />
      </div>
    );
  }
  if (check.state === "refused") {
    return (
      <div role="alert" className="mt-4 rounded-[14px] bg-field px-4 py-3">
        <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-refuse">{REFUSAL}</p>
        <p className="mt-1 text-[13px] leading-[1.4] text-sub">{check.problems.join(" ")}</p>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-[14px] bg-field px-4 py-3">
      <p className="text-[15px] leading-[1.4] tracking-[-0.01em] text-ink">Alter couldn't read this request from Hedera, so it can't be signed yet.</p>
      <p className="mt-1 text-[13px] leading-[1.4] text-sub">{check.message}</p>
      <button type="button" className="more mt-1 text-[13px]" onClick={onRetry}>
        Try again <span aria-hidden="true">›</span>
      </button>
    </div>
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
